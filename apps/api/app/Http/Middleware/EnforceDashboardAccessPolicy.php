<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Domains\Security\Services\DashboardAccessPolicyService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces `security_settings.dashboard_access_mode` (`public` | `ip_allowlist` | `mesh_only`)
 * on Control Plane API routes while exempting healthchecks, internal hub/Traefik bridges, and webhooks.
 */
final class EnforceDashboardAccessPolicy
{
    public function __construct(
        private readonly DashboardAccessPolicyService $policyService,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        if ($this->isExemptPath($request)) {
            return $next($request);
        }

        $policy = $this->policyService->currentPolicy();
        if ($policy['mode'] === 'public') {
            return $next($request);
        }

        if (! $this->policyService->isIpAllowed($request->ip(), $policy['mode'], $policy['allowed_cidrs'])) {
            return response()->json([
                'message' => 'Access denied by Control Plane dashboard access policy.',
                'code' => 'dashboard_access_denied',
                'mode' => $policy['mode'],
            ], 403);
        }

        return $next($request);
    }

    private function isExemptPath(Request $request): bool
    {
        return $request->is(
            'up',
            'api/v1/health',
            'api/v1/internal/*',
            'api/v1/webhooks/*',
            'install-agent.sh',
            'downloads/*',
        );
    }
}
