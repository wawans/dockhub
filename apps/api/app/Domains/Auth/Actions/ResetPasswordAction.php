<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SudoModeService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

/**
 * Completes Web SMTP password reset using a 60-minute single-use token (preserves 2FA).
 */
final class ResetPasswordAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
        private readonly SudoModeService $sudoMode,
    ) {}

    public function execute(string $email, string $token, string $newPassword): User
    {
        $normalized = strtolower(trim($email));
        $row = DB::table('password_reset_tokens')->where('email', $normalized)->first();

        if ($row === null || ! hash_equals((string) $row->token_hash, hash('sha256', $token))) {
            throw ValidationException::withMessages([
                'token' => ['This password reset token is invalid or has already been used.'],
            ]);
        }

        if (Carbon::parse((string) $row->expires_at)->isPast()) {
            DB::table('password_reset_tokens')->where('email', $normalized)->delete();
            throw ValidationException::withMessages([
                'token' => ['This password reset token has expired.'],
            ]);
        }

        $user = User::query()->where('email', $normalized)->first();
        if ($user === null) {
            throw ValidationException::withMessages([
                'email' => ['Account not found.'],
            ]);
        }

        DB::transaction(function () use ($user, $normalized, $newPassword): void {
            $user->forceFill(['password_hash' => Hash::make($newPassword)])->save();
            DB::table('password_reset_tokens')->where('email', $normalized)->delete();
            $user->tokens()->delete();
            DB::table('sessions')->where('user_id', $user->id)->delete();
            $this->sudoMode->lock($user);

            $this->audit->execute(
                action: 'auth.password_reset_web',
                actor: $user,
                targetType: 'user',
                targetId: $user->id,
                metadata: ['email' => $normalized],
            );
        });

        return $user;
    }
}
