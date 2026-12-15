<?php

declare(strict_types=1);

namespace App\Domains\Security\Services;

use App\Domains\Auth\Models\User;
use Illuminate\Support\Facades\Cache;

/**
 * Manages GitHub-style 15-minute Sudo Mode confirmations per user.
 */
final class SudoModeService
{
    public const TTL_SECONDS = 900;

    public function confirm(User $user): int
    {
        $expiresAt = now()->addSeconds(self::TTL_SECONDS)->getTimestamp();
        Cache::put($this->cacheKey($user->id), $expiresAt, self::TTL_SECONDS);

        return self::TTL_SECONDS;
    }

    public function lock(User $user): void
    {
        Cache::forget($this->cacheKey($user->id));
    }

    public function isActive(User $user): bool
    {
        return $this->remainingSeconds($user) > 0;
    }

    public function remainingSeconds(User $user): int
    {
        $expiresAt = Cache::get($this->cacheKey($user->id));
        if (! is_int($expiresAt) && ! is_numeric($expiresAt)) {
            return 0;
        }

        return max(0, (int) $expiresAt - now()->getTimestamp());
    }

    private function cacheKey(string $userId): string
    {
        return "dockhub:sudo:{$userId}";
    }
}
