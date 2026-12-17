<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Settings\Models\InstanceSetting;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\ValidationException;
use Throwable;

final class SettingsController extends Controller
{
    public function systemVersion(Request $request, InstanceSettingsResolver $instanceSettings): JsonResponse
    {
        $this->actor($request);

        $installed = trim((string) config('dockhub.version', '1.0.0-dev')) ?: '1.0.0-dev';
        $repo = trim((string) config('dockhub.github_repo', 'wawans/dockhub'));
        $forceRefresh = filter_var($request->query('refresh', false), FILTER_VALIDATE_BOOLEAN);
        $cacheKey = 'dockhub:system:latest_release';

        if ($forceRefresh) {
            Cache::forget($cacheKey);
        }

        /** @var array{latest_version: string, release_notes: string, published_at: ?string, release_url: string, checked_at: string, source: string} $release */
        $release = Cache::remember($cacheKey, 900, static function () use ($installed, $repo): array {
            $fallback = [
                'latest_version' => $installed,
                'release_notes' => '',
                'published_at' => null,
                'release_url' => "https://github.com/{$repo}/releases",
                'checked_at' => now()->toIso8601String(),
                'source' => 'local',
            ];

            if (app()->environment('testing') || $repo === '') {
                return $fallback;
            }

            try {
                $resp = Http::timeout(4)
                    ->withHeaders([
                        'Accept' => 'application/vnd.github+json',
                        'User-Agent' => 'Dockhub-ControlPlane',
                    ])
                    ->get("https://api.github.com/repos/{$repo}/releases/latest");

                if (! $resp->successful()) {
                    return $fallback;
                }

                $tag = trim((string) ($resp->json('tag_name') ?? ''));
                if ($tag === '') {
                    return $fallback;
                }

                return [
                    'latest_version' => $tag,
                    'release_notes' => trim((string) ($resp->json('body') ?? '')),
                    'published_at' => is_string($resp->json('published_at')) ? (string) $resp->json('published_at') : null,
                    'release_url' => is_string($resp->json('html_url')) ? (string) $resp->json('html_url') : $fallback['release_url'],
                    'checked_at' => now()->toIso8601String(),
                    'source' => 'github',
                ];
            } catch (Throwable) {
                return $fallback;
            }
        });

        $normInstalled = ltrim($installed, 'vV');
        $normLatest = ltrim($release['latest_version'], 'vV');
        $updateAvailable = $normLatest !== '' && $normLatest !== $normInstalled && version_compare($normLatest, $normInstalled, '>');

        return response()->json([
            'installed_version' => $installed,
            'latest_version' => $release['latest_version'],
            'update_available' => $updateAvailable,
            'release_notes' => $release['release_notes'],
            'published_at' => $release['published_at'],
            'release_url' => $release['release_url'],
            'checked_at' => $release['checked_at'],
            'timezone' => $instanceSettings->effective()['timezone'],
            'runtime_stack' => 'PHP '.PHP_MAJOR_VERSION.'.'.PHP_MINOR_VERSION.' · Laravel 13 · Go 1.24 · React 19',
            'update_command' => "sudo dockhub server update --version={$release['latest_version']}",
        ]);
    }

    public function general(Request $request, InstanceSettingsResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);

        return response()->json($this->formatGeneralResponse($actor, $resolver));
    }

    public function updateGeneral(
        Request $request,
        InstanceSettingsResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        if (! $actor->is_super_admin) {
            abort(403, 'Only Super Administrators can update Control Plane general settings.');
        }

        $validated = $request->validate([
            'instance_name' => ['required', 'string', 'min:2', 'max:120'],
            'panel_url' => ['required', 'url:http,https', 'max:255'],
            'hub_mesh_addr' => ['required', 'string', 'max:255'],
            'default_mesh_provider' => ['required', 'in:tailscale,headscale,custom'],
            'timezone' => ['required', 'timezone:all', 'max:64'],
            'sync_traefik_panel_config' => ['sometimes', 'boolean'],
        ]);

        $meshCheck = $resolver->validateHubMeshAddress((string) $validated['hub_mesh_addr']);
        if (! $meshCheck['ok']) {
            throw ValidationException::withMessages([
                'hub_mesh_addr' => [$meshCheck['error'] ?? 'Invalid Hub mesh address.'],
            ]);
        }

        $normalizedPanelUrl = rtrim(trim((string) $validated['panel_url']), '/');
        $normalizedHubMesh = trim((string) $validated['hub_mesh_addr']);
        $syncTraefik = array_key_exists('sync_traefik_panel_config', $validated)
            ? (bool) $validated['sync_traefik_panel_config']
            : true;

        $setting = $resolver->record() ?? new InstanceSetting;
        $setting->fill([
            'instance_name' => trim((string) $validated['instance_name']),
            'panel_url' => $normalizedPanelUrl,
            'hub_mesh_addr' => $normalizedHubMesh,
            'default_mesh_provider' => (string) $validated['default_mesh_provider'],
            'timezone' => (string) $validated['timezone'],
            'sync_traefik_panel_config' => $syncTraefik,
        ]);
        $setting->save();

        $traefikSynced = false;
        if ($syncTraefik) {
            $traefikSynced = $resolver->syncPanelTraefikConfig($normalizedPanelUrl);
        }

        $audit->execute(
            action: 'settings.general_updated',
            actor: $actor,
            workspaceId: null,
            targetType: 'instance_setting',
            targetId: $setting->id,
            metadata: [
                'instance_name' => $setting->instance_name,
                'panel_url' => $normalizedPanelUrl,
                'hub_mesh_addr' => $normalizedHubMesh,
                'default_mesh_provider' => $setting->default_mesh_provider,
                'traefik_synced' => $traefikSynced,
            ],
        );

        $response = $this->formatGeneralResponse($actor, $resolver);
        $response['traefik_synced'] = $traefikSynced;

        return response()->json($response);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatGeneralResponse(User $actor, InstanceSettingsResolver $resolver): array
    {
        $effective = $resolver->effective();
        $cert = $resolver->inspectHubCertificate($effective['hub_mesh_addr']);
        $latestRelease = $resolver->latestAgentRelease();

        return [
            'instance_name' => $effective['instance_name'],
            'panel_url' => $effective['panel_url'],
            'hub_mesh_addr' => $effective['hub_mesh_addr'],
            'hub_is_loopback' => $resolver->isLoopbackAddress($effective['hub_mesh_addr']),
            'default_mesh_provider' => $effective['default_mesh_provider'],
            'timezone' => $effective['timezone'],
            'sync_traefik_panel_config' => $effective['sync_traefik_panel_config'],
            'can_manage' => $actor->is_super_admin,
            'hub_certificate' => $cert,
            'latest_agent_release' => $latestRelease !== null ? [
                'version' => $latestRelease['version'],
                'commit' => $latestRelease['commit'],
                'built_at' => $latestRelease['built_at'],
                'architectures' => array_keys($latestRelease['artifacts']),
            ] : null,
        ];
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
