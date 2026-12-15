<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Models\Node;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Issues and atomically consumes single-use 30-second opaque Redis WebSocket stream tickets
 * (never puts JWTs or session tokens in query strings; see docs/security.md Section 3.4).
 */
final class StreamTicketController extends Controller
{
    private const TICKET_TTL_SECONDS = 30;

    public function issue(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $request->user();
        if (! $actor instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));

        $validated = $request->validate([
            'kind' => ['required', 'in:container_logs,container_exec,host_terminal'],
            'node_id' => ['required', 'uuid', 'exists:nodes,id'],
            'container_id' => ['nullable', 'string', 'max:128'],
            'shell' => ['nullable', 'in:/bin/bash,/bin/sh'],
        ]);

        $kind = (string) $validated['kind'];
        $requiredPermission = match ($kind) {
            'host_terminal' => Permission::HostTerminal,
            'container_exec' => Permission::ContainersExec,
            default => Permission::ContainersRead,
        };

        if (! $resolver->hasPermission($actor, $workspace, $requiredPermission)) {
            abort(403, "Missing permission {$requiredPermission->value} for {$kind}.");
        }

        $node = Node::query()->findOrFail((string) $validated['node_id']);
        $ticket = 'dhst_'.bin2hex(random_bytes(24));

        $payload = [
            'user_id' => $actor->id,
            'workspace_id' => $workspace?->id,
            'node_id' => $node->id,
            'container_id' => isset($validated['container_id']) ? (string) $validated['container_id'] : null,
            'kind' => $kind,
            'shell' => (string) ($validated['shell'] ?? '/bin/sh'),
            'issued_at' => now()->toIso8601String(),
        ];

        Cache::put($this->cacheKey($ticket), $payload, self::TICKET_TTL_SECONDS);

        $audit->execute(
            action: "stream.{$kind}.ticket_issued",
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'node',
            targetId: $node->id,
            metadata: [
                'kind' => $kind,
                'container_id' => $payload['container_id'],
            ],
        );

        return response()->json([
            'ticket' => $ticket,
            'expires_in_seconds' => self::TICKET_TTL_SECONDS,
            'ws_url' => "/ws/stream?ticket={$ticket}",
        ], 201);
    }

    /**
     * Atomically validates and deletes a single-use stream ticket (invoked by dockhub-hub on WS upgrade).
     */
    public function consume(Request $request): JsonResponse
    {
        $configured = (string) config('dockhub.hub_internal_secret', '');
        $provided = (string) $request->header('X-Dockhub-Hub-Secret', '');
        if ($configured === '' || ! hash_equals($configured, $provided)) {
            abort(401, 'Invalid internal hub secret.');
        }

        $validated = $request->validate([
            'ticket' => ['required', 'string'],
        ]);

        $ticket = trim((string) $validated['ticket']);
        $payload = Cache::pull($this->cacheKey($ticket));
        if (! is_array($payload)) {
            return response()->json(['valid' => false, 'message' => 'Ticket is invalid, expired, or already used.'], 401);
        }

        return response()->json([
            'valid' => true,
            'session' => $payload,
        ]);
    }

    private function cacheKey(string $ticket): string
    {
        return "dockhub:stream_ticket:{$ticket}";
    }
}
