<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Deployments\Models\Deployment;
use App\Domains\Ingress\Models\Domain;
use App\Domains\Security\Models\AuditLog;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;

final class AuditLogController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $request->user();
        if (! $actor instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        Gate::forUser($actor)->authorize('viewAny', [AuditLog::class, $workspace]);

        $applicationId = trim((string) $request->query('application_id', ''));

        $query = AuditLog::query()
            ->with('actor:id,name,email')
            ->when($workspace !== null && ! $actor->is_super_admin, fn ($q) => $q->where('workspace_id', $workspace->id));

        if ($applicationId !== '') {
            $deploymentIds = Deployment::query()
                ->where('target_type', 'application')
                ->where('target_id', $applicationId)
                ->pluck('id')
                ->all();
            $domainIds = Domain::query()
                ->where('application_id', $applicationId)
                ->pluck('id')
                ->all();

            $relatedIds = array_values(array_unique(array_merge([$applicationId], $deploymentIds, $domainIds)));

            $query->where(function ($q) use ($applicationId, $relatedIds): void {
                $q->whereIn('target_id', $relatedIds)
                    ->orWhere('metadata->application_id', $applicationId);
            });
        }

        $logs = $query
            ->orderByDesc('created_at')
            ->limit(200)
            ->get()
            ->map(fn (AuditLog $log): array => [
                'id' => $log->id,
                'actor' => $log->actor !== null ? $log->actor->name : ucfirst($log->actor_type),
                'actor_type' => $log->actor_type,
                'action' => $log->action,
                'target' => $this->formatHumanDetail($log),
                'target_type' => $log->target_type,
                'target_id' => $log->target_id,
                'ip' => $log->ip_address ?? '-',
                'metadata' => $log->metadata,
                'created_at' => $log->created_at->toIso8601String(),
            ])
            ->values();

        return response()->json(['data' => $logs]);
    }

    private function formatHumanDetail(AuditLog $log): string
    {
        $meta = $log->metadata;
        $app = is_string($meta['app'] ?? null) ? trim($meta['app']) : (is_string($meta['name'] ?? null) ? trim($meta['name']) : '');
        $node = is_string($meta['target_node'] ?? null) ? trim($meta['target_node']) : (is_string($meta['build_node'] ?? null) ? trim($meta['build_node']) : '');
        $trigger = is_string($meta['trigger'] ?? null) ? trim($meta['trigger']) : '';
        $hostname = is_string($meta['hostname'] ?? null) ? trim($meta['hostname']) : '';
        $commit = is_string($meta['commit'] ?? null) ? trim($meta['commit']) : (is_string($meta['target_commit'] ?? null) ? trim($meta['target_commit']) : '');

        $summary = match ($log->action) {
            'deployments.triggered' => trim(
                ($trigger !== '' ? ucfirst(str_replace('_', ' ', $trigger)).' deploy' : 'Deployment triggered')
                .($app !== '' ? " of {$app}" : '')
                .($node !== '' ? " on {$node}" : ''),
            ),
            'deployments.pinned' => trim('Pinned release'.($commit !== '' ? " {$commit}" : '').($app !== '' ? " of {$app}" : '')),
            'deployments.unpinned' => trim('Unpinned release'.($commit !== '' ? " {$commit}" : '').($app !== '' ? " of {$app}" : '')),
            'deployments.rolled_back' => trim('Rolled back'.($app !== '' ? " {$app}" : '').($commit !== '' ? " to {$commit}" : '')),
            'domains.created' => $hostname !== '' ? "Added domain {$hostname}" : 'Added application domain',
            'domains.updated' => $hostname !== '' ? "Updated routing for {$hostname}" : 'Updated domain routing',
            'domains.deleted' => $hostname !== '' ? "Removed domain {$hostname}" : 'Removed domain',
            'applications.created' => $app !== '' ? "Created application {$app}" : 'Created application',
            'applications.updated' => $app !== '' ? "Updated configuration for {$app}" : 'Updated application configuration',
            'applications.deleted' => $app !== '' ? "Deleted application {$app}" : 'Deleted application',
            'applications.deploy_hook_regenerated' => $app !== '' ? "Regenerated deploy hook for {$app}" : 'Regenerated deploy hook',
            'settings.general_updated' => is_string($meta['panel_url'] ?? null)
                ? 'Updated Control Plane settings ('.$meta['panel_url'].')'
                : 'Updated Control Plane general settings',
            'nodes.agent_upgrade_triggered' => is_string($meta['node_name'] ?? null) && is_string($meta['target_version'] ?? null)
                ? 'Upgraded agent on '.$meta['node_name'].' to '.$meta['target_version']
                : 'Triggered remote agent upgrade',
            'nodes.updated' => is_string($meta['previous_name'] ?? null) && is_string($meta['name'] ?? null) && $meta['previous_name'] !== $meta['name']
                ? 'Renamed server '.$meta['previous_name'].' to '.$meta['name']
                : 'Updated server settings',
            default => '',
        };

        if ($summary !== '') {
            return $summary;
        }

        $parts = [];
        foreach ($meta as $k => $v) {
            if ($k === 'application_id' || is_array($v) || is_object($v)) {
                continue;
            }
            $strVal = is_bool($v) ? ($v ? 'true' : 'false') : trim((string) $v);
            if ($strVal !== '') {
                $parts[] = "{$k}: {$strVal}";
            }
            if (count($parts) >= 3) {
                break;
            }
        }

        if ($parts !== []) {
            return implode(' · ', $parts);
        }

        if ($log->target_type !== null) {
            return $log->target_id !== null
                ? ucfirst(str_replace('_', ' ', $log->target_type)).' ('.substr($log->target_id, 0, 8).'…)'
                : ucfirst(str_replace('_', ' ', $log->target_type));
        }

        return '-';
    }
}
