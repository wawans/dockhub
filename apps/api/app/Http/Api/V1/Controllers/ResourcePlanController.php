<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

final class ResourcePlanController extends Controller
{
    public function index(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));

        $plans = ResourcePlan::query()
            ->where(function ($q) use ($workspace): void {
                $q->whereNull('workspace_id');
                if ($workspace !== null) {
                    $q->orWhere('workspace_id', $workspace->id);
                }
            })
            ->orderByDesc('is_system')
            ->orderBy('cpu_millicores')
            ->get()
            ->map(fn (ResourcePlan $p): array => $this->format($p))
            ->values();

        return response()->json(['data' => $plans]);
    }

    public function store(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to manage resource plans.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'cpu_millicores' => ['nullable', 'integer', 'min:100', 'max:128000'],
            'memory_mb' => ['nullable', 'integer', 'min:64', 'max:524288'],
            'memory_swap_mb' => ['nullable', 'integer', 'min:64', 'max:1048576'],
            'pids_limit' => ['nullable', 'integer', 'min:32', 'max:65536'],
            'disk_limit_mb' => ['nullable', 'integer', 'min:256', 'max:10485760'],
            'log_max_size_mb' => ['sometimes', 'integer', 'min:1', 'max:500'],
            'log_max_files' => ['sometimes', 'integer', 'min:1', 'max:20'],
            'is_unlimited' => ['sometimes', 'boolean'],
        ]);

        $unlimited = (bool) ($validated['is_unlimited'] ?? false);
        $plan = ResourcePlan::query()->create([
            'workspace_id' => $workspace?->id,
            'name' => trim((string) $validated['name']),
            'slug' => Str::slug((string) $validated['name']).'-'.Str::lower(Str::random(4)),
            'cpu_millicores' => $unlimited ? null : ($validated['cpu_millicores'] ?? null),
            'memory_mb' => $unlimited ? null : ($validated['memory_mb'] ?? null),
            'memory_swap_mb' => $unlimited ? null : ($validated['memory_swap_mb'] ?? null),
            'pids_limit' => $unlimited ? null : ($validated['pids_limit'] ?? 256),
            'disk_limit_mb' => $unlimited ? null : ($validated['disk_limit_mb'] ?? null),
            'log_max_size_mb' => (int) ($validated['log_max_size_mb'] ?? 20),
            'log_max_files' => (int) ($validated['log_max_files'] ?? 3),
            'is_default' => false,
            'is_system' => false,
        ]);

        $audit->execute(
            action: 'resource_plans.created',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'resource_plan',
            targetId: $plan->id,
            metadata: ['name' => $plan->name],
        );

        return response()->json($this->format($plan), 201);
    }

    public function update(
        Request $request,
        ResourcePlan $resourcePlan,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to manage resource plans.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'cpu_millicores' => ['nullable', 'integer', 'min:100', 'max:128000'],
            'memory_mb' => ['nullable', 'integer', 'min:64', 'max:524288'],
            'memory_swap_mb' => ['nullable', 'integer', 'min:64', 'max:1048576'],
            'pids_limit' => ['nullable', 'integer', 'min:32', 'max:65536'],
            'disk_limit_mb' => ['nullable', 'integer', 'min:256', 'max:10485760'],
            'log_max_size_mb' => ['sometimes', 'integer', 'min:1', 'max:500'],
            'log_max_files' => ['sometimes', 'integer', 'min:1', 'max:20'],
            'is_unlimited' => ['sometimes', 'boolean'],
        ]);

        $unlimited = $resourcePlan->is_system || (bool) ($validated['is_unlimited'] ?? false);
        $resourcePlan->forceFill([
            'name' => $resourcePlan->is_system ? $resourcePlan->name : trim((string) $validated['name']),
            'cpu_millicores' => $unlimited ? null : ($validated['cpu_millicores'] ?? null),
            'memory_mb' => $unlimited ? null : ($validated['memory_mb'] ?? null),
            'memory_swap_mb' => $unlimited ? null : ($validated['memory_swap_mb'] ?? null),
            'pids_limit' => $unlimited ? null : ($validated['pids_limit'] ?? null),
            'disk_limit_mb' => $unlimited ? null : ($validated['disk_limit_mb'] ?? null),
            'log_max_size_mb' => (int) ($validated['log_max_size_mb'] ?? $resourcePlan->log_max_size_mb),
            'log_max_files' => (int) ($validated['log_max_files'] ?? $resourcePlan->log_max_files),
        ])->save();

        $audit->execute(
            action: 'resource_plans.updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'resource_plan',
            targetId: $resourcePlan->id,
            metadata: ['name' => $resourcePlan->name],
        );

        return response()->json($this->format($resourcePlan));
    }

    public function destroy(
        Request $request,
        ResourcePlan $resourcePlan,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to delete resource plans.');
        }

        if ($resourcePlan->is_system) {
            abort(403, 'System resource plans cannot be deleted.');
        }

        $id = $resourcePlan->id;
        $name = $resourcePlan->name;
        $resourcePlan->delete();

        $audit->execute(
            action: 'resource_plans.deleted',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'resource_plan',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    /**
     * @return array<string, mixed>
     */
    private function format(ResourcePlan $p): array
    {
        $unlimited = $p->isUnlimited();

        return [
            'id' => $p->id,
            'name' => $p->name,
            'slug' => $p->slug,
            'cpu' => $p->cpu_millicores !== null ? rtrim(rtrim(number_format($p->cpu_millicores / 1000, 2), '0'), '.').' vCPU' : 'Unlimited',
            'cpu_millicores' => $p->cpu_millicores,
            'ram' => $p->memory_mb !== null
                ? ($p->memory_mb >= 1024 ? round($p->memory_mb / 1024, 1).' GB' : "{$p->memory_mb} MB")
                : 'Unlimited',
            'ram_mb' => $p->memory_mb,
            'pids' => $p->pids_limit,
            'disk' => $p->disk_limit_mb !== null
                ? ($p->disk_limit_mb >= 1024 ? round($p->disk_limit_mb / 1024, 1).' GB' : "{$p->disk_limit_mb} MB")
                : 'Unlimited',
            'disk_limit_mb' => $p->disk_limit_mb,
            'logs' => "{$p->log_max_size_mb}m × {$p->log_max_files}",
            'is_unlimited' => $unlimited,
            'is_system' => $p->is_system,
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
