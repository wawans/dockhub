<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Domains\Auth\Actions\BreakGlassResetPasswordAction;
use Illuminate\Console\Command;
use Throwable;

final class ResetPasswordCommand extends Command
{
    protected $signature = 'dockhub:reset-password
        {--email= : Target user email address}
        {--password= : New password (omitting prompts interactively without echo)}
        {--reset-2fa : Also disable 2FA TOTP for the user}';

    protected $description = 'Break-glass CLI password and optional 2FA reset (revokes active sessions and logs to audit_logs)';

    public function handle(BreakGlassResetPasswordAction $action): int
    {
        $email = (string) ($this->option('email') ?: $this->ask('Account email address'));
        $password = (string) ($this->option('password') ?: '');
        $reset2fa = (bool) $this->option('reset-2fa');

        if ($password === '') {
            $password = (string) $this->secret('New password (min 8 characters)');
            $confirmation = (string) $this->secret('Confirm new password');
            if ($password !== $confirmation) {
                $this->error('Passwords do not match.');

                return self::FAILURE;
            }
        }

        try {
            $user = $action->execute($email, $password, $reset2fa);
            $this->info("Password reset complete for {$user->email}. Active sessions/tokens revoked.");
            if ($reset2fa) {
                $this->warn('Two-factor authentication has been disabled for this account.');
            }

            return self::SUCCESS;
        } catch (Throwable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
    }
}
