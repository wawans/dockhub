<?php

declare(strict_types=1);

namespace App\Domains\Auth\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Auth\Services\TotpService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

final class LoginAction
{
    public function __construct(
        private readonly TotpService $totp,
        private readonly RecordAuditLogAction $audit,
    ) {}

    /**
     * @return array{user: User, requires_two_factor: bool}
     */
    public function execute(string $email, string $password, ?string $totpCode = null): array
    {
        $normalized = strtolower(trim($email));
        $user = User::query()->where('email', $normalized)->first();

        if ($user === null || $user->password_hash === null || ! Hash::check($password, $user->password_hash)) {
            throw ValidationException::withMessages([
                'email' => ['The provided credentials are incorrect.'],
            ]);
        }

        if ($user->hasTwoFactorEnabled()) {
            if ($totpCode === null || trim($totpCode) === '') {
                return ['user' => $user, 'requires_two_factor' => true];
            }

            $secret = (string) $user->two_factor_secret_encrypted;
            if (! $this->totp->verify($secret, $totpCode)) {
                throw ValidationException::withMessages([
                    'totp_code' => ['Invalid 6-digit authentication code.'],
                ]);
            }
        }

        $user->forceFill(['last_login_at' => now()])->save();

        $this->audit->execute(
            action: 'auth.login',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
            metadata: ['method' => $user->hasTwoFactorEnabled() ? 'password_2fa' : 'password'],
        );

        return ['user' => $user, 'requires_two_factor' => false];
    }
}
