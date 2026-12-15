<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Services\SudoModeService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class EnsureRecentSudoConfirmation
{
    public function __construct(
        private readonly SudoModeService $sudoMode,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return response()->json(['message' => 'Unauthenticated.'], 401);
        }

        if (! $this->sudoMode->isActive($user)) {
            return response()->json([
                'code' => 'sudo_required',
                'message' => 'Please confirm your password or 2FA code to continue.',
            ], 423);
        }

        return $next($request);
    }
}
