<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SudoModeService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

/**
 * Break-glass CLI password & 2FA recovery (`dockhub:reset-password` / `dockhub server reset-password`).
 * Revokes all active tokens/sessions and logs `auth.password_reset_cli` to audit_logs.
 */
final class BreakGlassResetPasswordAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
        private readonly SudoModeService $sudoMode,
    ) {}

    public function execute(string $email, string $newPassword, bool $resetTwoFactor = false): User
    {
        $normalizedEmail = strtolower(trim($email));
        if (strlen($newPassword) < 8) {
            throw new RuntimeException('Password must be at least 8 characters.');
        }

        $user = User::query()->where('email', $normalizedEmail)->first();
        if ($user === null) {
            throw new RuntimeException("User \"{$normalizedEmail}\" not found.");
        }

        DB::transaction(function () use ($user, $newPassword, $resetTwoFactor): void {
            $updates = [
                'password_hash' => Hash::make($newPassword),
            ];
            if ($resetTwoFactor) {
                $updates['two_factor_secret_encrypted'] = null;
                $updates['two_factor_confirmed_at'] = null;
            }

            $user->forceFill($updates)->save();

            // Revoke all Personal Access Tokens and database sessions.
            $user->tokens()->delete();
            DB::table('sessions')->where('user_id', $user->id)->delete();
            $this->sudoMode->lock($user);

            $this->audit->execute(
                action: 'auth.password_reset_cli',
                actor: $user,
                targetType: 'user',
                targetId: $user->id,
                metadata: [
                    'email' => $user->email,
                    'reset_2fa' => $resetTwoFactor,
                ],
                actorType: 'system',
            );
        });

        return $user->fresh() ?? $user;
    }
}
