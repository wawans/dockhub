<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Ingress\Models\TraefikConfig;
use App\Domains\Ingress\Services\TraefikDynamicConfigBuilder;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

final class TraefikConfigController extends Controller
{
    /**
     * Traefik v3 Dynamic HTTP Provider endpoint (`GET /api/v1/internal/traefik/config`).
     */
    public function dynamicProvider(Request $request, TraefikDynamicConfigBuilder $builder): JsonResponse
    {
        $configured = trim((string) config('dockhub.hub_internal_secret', ''));
        $provided = (string) $request->header('X-Dockhub-Hub-Secret', '');
        if ($configured === '' || ! hash_equals($configured, $provided)) {
            abort(401, 'Invalid internal Traefik provider secret.');
        }

        return response()->json($builder->buildHttpProviderPayload(), 200, [], JSON_UNESCAPED_SLASHES);
    }

    public function show(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to view Traefik configuration.');
        }

        $cfg = $this->resolveConfig($workspace?->id, $builder);

        return response()->json($this->format($cfg, $builder));
    }

    public function updateStatic(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to edit Traefik static config.');
        }

        $validated = $request->validate([
            'static_yaml' => ['required', 'string', 'min:10'],
            'acme_email' => ['required', 'email:rfc', 'max:255'],
        ]);

        $cfg = $this->resolveConfig($workspace?->id, $builder);
        $cfg->forceFill([
            'static_yaml' => (string) $validated['static_yaml'],
            'acme_email' => trim((string) $validated['acme_email']),
            'restart_required' => true,
            'updated_by' => $actor->name,
        ])->save();

        $this->persistTraefikFiles($cfg);

        $audit->execute(
            action: 'traefik.static_config_updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'traefik_config',
            targetId: $cfg->id,
            metadata: ['acme_email' => $cfg->acme_email],
        );

        return response()->json($this->format($cfg, $builder));
    }

    public function resetStatic(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to reset Traefik static config.');
        }

        $cfg = $this->resolveConfig($workspace?->id, $builder);
        $cfg->forceFill([
            'static_yaml' => $builder->defaultStaticYaml($cfg->acme_email),
            'restart_required' => true,
            'updated_by' => $actor->name,
        ])->save();

        $audit->execute(
            action: 'traefik.static_config_reset',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'traefik_config',
            targetId: $cfg->id,
        );

        return response()->json($this->format($cfg, $builder));
    }

    public function updateCustom(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to edit Traefik custom.yml.');
        }

        $validated = $request->validate([
            'yaml' => ['nullable', 'string'],
        ]);

        $cfg = $this->resolveConfig($workspace?->id, $builder);
        $cfg->forceFill([
            'custom_dynamic_yaml' => (string) ($validated['yaml'] ?? ''),
            'updated_by' => $actor->name,
        ])->save();

        $this->persistTraefikFiles($cfg);

        $audit->execute(
            action: 'traefik.custom_config_updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'traefik_config',
            targetId: $cfg->id,
        );

        return response()->json($this->format($cfg, $builder));
    }

    public function updateEnv(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to edit Traefik environment variables.');
        }

        $validated = $request->validate([
            'dns_provider_preset' => ['required', 'in:cloudflare,route53,digitalocean,hetzner,porkbun,ovh,custom_dns01,manual'],
            'env_vars' => ['required', 'array'],
            'env_vars.*.key' => ['required', 'string', 'max:128'],
            'env_vars.*.value' => ['nullable', 'string', 'max:4096'],
            'env_vars.*.is_secret' => ['sometimes', 'boolean'],
        ]);

        $sanitized = [];
        foreach ($validated['env_vars'] as $item) {
            $key = strtoupper(trim((string) $item['key']));
            if ($builder->isBlockedEnvKey($key)) {
                throw ValidationException::withMessages([
                    'env_vars' => ["Environment variable '{$key}' is blocked for host OS security."],
                ]);
            }
            $sanitized[] = [
                'key' => $key,
                'value' => (string) ($item['value'] ?? ''),
                'is_secret' => (bool) ($item['is_secret'] ?? true),
            ];
        }

        $cfg = $this->resolveConfig($workspace?->id, $builder);
        $cfg->forceFill([
            'dns_provider_preset' => (string) $validated['dns_provider_preset'],
            'env_vars_encrypted' => json_encode($sanitized, JSON_THROW_ON_ERROR),
            'restart_required' => true,
            'updated_by' => $actor->name,
        ])->save();

        $this->persistTraefikFiles($cfg);

        $audit->execute(
            action: 'traefik.env_vars_updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'traefik_config',
            targetId: $cfg->id,
            metadata: ['provider' => $cfg->dns_provider_preset, 'keys_count' => count($sanitized)],
        );

        return response()->json($this->format($cfg, $builder));
    }

    public function restart(
        Request $request,
        WorkspacePermissionResolver $resolver,
        TraefikDynamicConfigBuilder $builder,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::DomainsManage)) {
            abort(403, 'Insufficient permissions to restart Traefik.');
        }

        $cfg = $this->resolveConfig($workspace?->id, $builder);
        $this->persistTraefikFiles($cfg);

        $dir = trim((string) config('dockhub.traefik_dir', ''));
        if ($dir !== '' && ! app()->environment('testing')) {
            @file_put_contents(
                rtrim($dir, '/').'/.restart-requested',
                json_encode(['requested_at' => now()->toIso8601String(), 'requested_by' => $actor->email], JSON_THROW_ON_ERROR)."\n",
            );
        }

        $cfg->forceFill([
            'restart_required' => false,
            'last_restarted_at' => now(),
            'updated_by' => $actor->name,
        ])->save();

        $audit->execute(
            action: 'traefik.restarted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'traefik_config',
            targetId: $cfg->id,
        );

        $payload = $this->format($cfg, $builder);
        $payload['restart_command'] = 'sudo dockhub traefik restart';
        $payload['notice'] = 'Traefik files persisted to disk. Run `sudo dockhub traefik restart` on the Control Plane host to apply static or .env.traefik changes.';

        return response()->json($payload);
    }

    private function resolveConfig(?string $workspaceId, TraefikDynamicConfigBuilder $builder): TraefikConfig
    {
        $existing = TraefikConfig::query()
            ->when($workspaceId !== null, fn ($q) => $q->where('workspace_id', $workspaceId))
            ->first();

        if ($existing !== null) {
            return $existing;
        }

        $defaultEmail = trim((string) config('dockhub.acme_email', ''));
        if ($defaultEmail === '') {
            $appHost = parse_url((string) config('app.url', ''), PHP_URL_HOST);
            $defaultEmail = is_string($appHost) && $appHost !== '' && $appHost !== 'localhost' && ! filter_var($appHost, FILTER_VALIDATE_IP)
                ? "admin@{$appHost}"
                : 'admin@example.com';
        }

        return TraefikConfig::query()->create([
            'workspace_id' => $workspaceId,
            'acme_email' => $defaultEmail,
            'dns_provider_preset' => 'cloudflare',
            'static_yaml' => $builder->defaultStaticYaml($defaultEmail),
            'custom_dynamic_yaml' => "# Custom Traefik dynamic configuration (hot-reloaded automatically)\n# Example:\n# http:\n#   middlewares:\n#     my-custom-header:\n#       headers:\n#         customResponseHeaders:\n#           X-Powered-By: Dockhub\n",
            'env_vars_encrypted' => '[]',
            'restart_required' => false,
            'last_restarted_at' => now(),
            'updated_by' => 'System',
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function format(TraefikConfig $cfg, TraefikDynamicConfigBuilder $builder): array
    {
        $decoded = [];
        if (is_string($cfg->env_vars_encrypted) && $cfg->env_vars_encrypted !== '') {
            $parsed = json_decode($cfg->env_vars_encrypted, true);
            if (is_array($parsed)) {
                $decoded = $parsed;
            }
        }

        return [
            'acme_email' => $cfg->acme_email,
            'dns_provider_preset' => $cfg->dns_provider_preset,
            'static_yaml' => $cfg->static_yaml,
            'default_static_yaml' => $builder->defaultStaticYaml($cfg->acme_email),
            'custom_dynamic_yaml' => $cfg->custom_dynamic_yaml,
            'env_vars' => $decoded,
            'restart_required' => $cfg->restart_required,
            'last_restarted_at' => $cfg->last_restarted_at !== null ? $cfg->last_restarted_at->diffForHumans() : 'Never',
            'updated_at' => $cfg->updated_at->toIso8601String(),
            'updated_by' => $cfg->updated_by,
        ];
    }

    private function persistTraefikFiles(TraefikConfig $cfg): void
    {
        $dir = trim((string) config('dockhub.traefik_dir', ''));
        if ($dir === '' || app()->environment('testing')) {
            return;
        }

        $dynamicDir = rtrim($dir, '/').'/dynamic';
        if (! is_dir($dynamicDir)) {
            @mkdir($dynamicDir, 0o755, true);
        }

        $staticPath = rtrim($dir, '/').'/traefik.yml';
        if (is_file($staticPath)) {
            @copy($staticPath, $staticPath.'.bak');
        }
        $renderedStaticYaml = $cfg->static_yaml;
        $hubSecret = trim((string) config('dockhub.hub_internal_secret', ''));
        if ($hubSecret !== '') {
            $renderedStaticYaml = str_replace('${DOCKHUB_HUB_INTERNAL_SECRET}', $hubSecret, $renderedStaticYaml);
        }
        @file_put_contents($staticPath, $renderedStaticYaml);
        @chmod($staticPath, 0o600);

        $customPath = $dynamicDir.'/custom.yml';
        @file_put_contents($customPath, $cfg->custom_dynamic_yaml);

        $envPath = rtrim($dir, '/').'/.env.traefik';
        if (is_file($envPath)) {
            @copy($envPath, $envPath.'.bak');
        }
        $decoded = is_string($cfg->env_vars_encrypted) ? json_decode($cfg->env_vars_encrypted, true) : [];
        if (is_array($decoded)) {
            $lines = [];
            foreach ($decoded as $item) {
                if (is_array($item) && isset($item['key'])) {
                    $lines[] = trim((string) $item['key']).'='.(string) ($item['value'] ?? '');
                }
            }
            @file_put_contents($envPath, implode("\n", $lines)."\n");
            @chmod($envPath, 0o600);
        }
    }

    private function actor(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        return $user;
    }
}
