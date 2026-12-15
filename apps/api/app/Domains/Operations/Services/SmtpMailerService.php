<?php

declare(strict_types=1);

namespace App\Domains\Operations\Services;

use App\Domains\Operations\Models\NotificationChannel;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Mail;

/**
 * Configures and dispatches emails using dynamic SMTP settings stored in notification_channels
 * (System SMTP Mailer or additional SMTP channels) without mutating static .env mail config.
 */
final class SmtpMailerService
{
    /**
     * Resolves the enabled System SMTP Mailer configuration, if present.
     *
     * @return array<string, mixed>|null
     */
    public function resolveSystemMailerConfig(): ?array
    {
        $channel = NotificationChannel::query()
            ->where('type', 'smtp')
            ->where('is_system_mailer', true)
            ->where('is_enabled', true)
            ->first();

        if ($channel === null) {
            return null;
        }

        $cfg = json_decode($channel->config_encrypted, true);
        if (! is_array($cfg)) {
            return null;
        }

        $host = trim((string) ($cfg['host'] ?? ''));
        if ($host === '') {
            return null;
        }

        return $cfg;
    }

    /**
     * Extracts normalized SMTP parameters from a channel config payload.
     *
     * @param  array<string, mixed>  $cfg
     * @return array{host: string, port: int, encryption: string, username: ?string, password: ?string, from_address: string, from_name: string}
     */
    public function normalizeConfig(array $cfg): array
    {
        $host = trim((string) ($cfg['host'] ?? config('mail.mailers.smtp.host', 'mailpit')));
        $port = (int) ($cfg['port'] ?? config('mail.mailers.smtp.port', 1025));
        if ($port <= 0 || $port > 65535) {
            $port = 587;
        }

        $encryption = strtolower(trim((string) ($cfg['encryption'] ?? 'tls')));
        if (! in_array($encryption, ['ssl', 'tls', 'none'], true)) {
            $encryption = $port === 465 ? 'ssl' : 'tls';
        }

        $username = isset($cfg['username']) && trim((string) $cfg['username']) !== ''
            ? trim((string) $cfg['username'])
            : null;
        $password = isset($cfg['password']) && (string) $cfg['password'] !== ''
            ? (string) $cfg['password']
            : null;

        $fromAddress = trim((string) (
            $cfg['fromAddress']
            ?? $cfg['from_address']
            ?? $cfg['fromEmail']
            ?? config('mail.from.address', 'noreply@dockhub.local')
        ));
        if ($fromAddress === '') {
            $fromAddress = 'noreply@dockhub.local';
        }

        $fromName = trim((string) (
            $cfg['fromName']
            ?? $cfg['from_name']
            ?? config('mail.from.name', 'Dockhub Control Plane')
        ));
        if ($fromName === '') {
            $fromName = 'Dockhub Control Plane';
        }

        return [
            'host' => $host,
            'port' => $port,
            'encryption' => $encryption,
            'username' => $username,
            'password' => $password,
            'from_address' => $fromAddress,
            'from_name' => $fromName,
        ];
    }

    /**
     * Dispatches a plain-text email via an isolated dynamic Laravel 13 SMTP mailer definition.
     *
     * @param  array<string, mixed>  $rawConfig
     */
    public function sendRaw(array $rawConfig, string $toEmail, string $subject, string $body): void
    {
        $cfg = $this->normalizeConfig($rawConfig);

        $mailerConfig = [
            'transport' => 'smtp',
            'scheme' => $cfg['encryption'] === 'ssl' ? 'smtps' : 'smtp',
            'host' => $cfg['host'],
            'port' => $cfg['port'],
            'username' => $cfg['username'],
            'password' => $cfg['password'],
            'timeout' => 10,
            'auto_tls' => $cfg['encryption'] !== 'none',
        ];

        $mailerName = 'dockhub_dynamic_smtp';
        Config::set("mail.mailers.{$mailerName}", $mailerConfig);
        Mail::purge($mailerName);

        Mail::mailer($mailerName)->raw(
            $body,
            static function ($msg) use ($cfg, $toEmail, $subject): void {
                $msg->from($cfg['from_address'], $cfg['from_name'])
                    ->to($toEmail)
                    ->subject($subject);
            },
        );
    }
}
