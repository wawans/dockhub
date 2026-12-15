<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Operations\Services\SmtpMailerService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;

/**
 * Generates a 60-minute single-use password reset token and sends an email via configured SMTP.
 * Always completes silently for unknown emails to prevent account enumeration.
 */
final class ForgotPasswordAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
        private readonly SmtpMailerService $smtpMailer,
        private readonly InstanceSettingsResolver $instanceSettings,
    ) {}

    public function execute(string $email): ?string
    {
        $normalized = strtolower(trim($email));
        $user = User::query()->where('email', $normalized)->first();
        if ($user === null) {
            return null;
        }

        $plainToken = Str::random(64);
        $tokenHash = hash('sha256', $plainToken);

        DB::table('password_reset_tokens')->updateOrInsert(
            ['email' => $normalized],
            [
                'token_hash' => $tokenHash,
                'expires_at' => now()->addMinutes(60),
                'created_at' => now(),
            ],
        );

        $panelUrl = $this->instanceSettings->panelUrl();
        $resetUrl = rtrim($panelUrl, '/').'/reset-password?token='.urlencode($plainToken).'&email='.urlencode($normalized);
        $body = "Hello {$user->name},\n\nUse this single-use link to reset your Dockhub password (valid for 60 minutes):\n{$resetUrl}\n\nIf you did not request a password reset, you can safely ignore this email.";

        $systemSmtp = $this->smtpMailer->resolveSystemMailerConfig();
        if ($systemSmtp !== null && ! app()->environment('testing')) {
            $this->smtpMailer->sendRaw($systemSmtp, $user->email, 'Dockhub Password Reset', $body);
        } else {
            Mail::raw(
                $body,
                static function ($message) use ($user): void {
                    $message->to($user->email)->subject('Dockhub Password Reset');
                },
            );
        }

        $this->audit->execute(
            action: 'auth.password_reset_requested',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
            metadata: ['email' => $normalized],
        );

        return $plainToken;
    }
}
