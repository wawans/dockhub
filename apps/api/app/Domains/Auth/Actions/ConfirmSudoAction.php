<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Auth\Services\TotpService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SudoModeService;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

final class ConfirmSudoAction
{
    public function __construct(
        private readonly TotpService $totp,
        private readonly SudoModeService $sudoMode,
        private readonly RecordAuditLogAction $audit,
    ) {}

    public function execute(User $user, ?string $password, ?string $totpCode): int
    {
        $verified = false;
        $method = 'password';

        if ($totpCode !== null && trim($totpCode) !== '') {
            if (! $user->hasTwoFactorEnabled()) {
                throw ValidationException::withMessages([
                    'totp_code' => ['Two-factor authentication is not enabled on this account.'],
                ]);
            }
            $verified = $this->totp->verify((string) $user->two_factor_secret_encrypted, $totpCode);
            $method = 'totp';
        } elseif ($password !== null && $password !== '') {
            $verified = $user->password_hash !== null && Hash::check($password, $user->password_hash);
            $method = 'password';
        }

        if (! $verified) {
            throw ValidationException::withMessages([
                $method === 'totp' ? 'totp_code' : 'password' => ['Verification failed. Please check your credentials.'],
            ]);
        }

        $ttl = $this->sudoMode->confirm($user);

        $this->audit->execute(
            action: 'auth.sudo_confirmed',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
            metadata: ['method' => $method],
        );

        return $ttl;
    }
}
