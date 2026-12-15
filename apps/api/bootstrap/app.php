<?php

declare(strict_types=1);

use App\Http\Middleware\EnforceDashboardAccessPolicy;
use App\Http\Middleware\EnsureRecentSudoConfirmation;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $rawProxies = trim((string) env('TRUSTED_PROXIES', '127.0.0.1/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,::1/128,fc00::/7'));
        $trustedProxies = $rawProxies === '*'
            ? '*'
            : array_values(array_filter(array_map('trim', explode(',', $rawProxies))));

        $middleware->trustProxies(at: $trustedProxies === [] ? '127.0.0.1' : $trustedProxies);
        $middleware->statefulApi();
        $middleware->validateCsrfTokens(except: ['api/*']);
        $middleware->prependToGroup('api', EnforceDashboardAccessPolicy::class);
        $middleware->alias([
            'sudo' => EnsureRecentSudoConfirmation::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request): bool => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
