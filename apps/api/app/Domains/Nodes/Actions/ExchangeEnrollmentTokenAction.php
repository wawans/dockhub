<?php

declare(strict_types=1);

namespace App\Domains\Nodes\Actions;

use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Models\NodeEnrollmentToken;
use App\Domains\Security\Actions\RecordAuditLogAction;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class ExchangeEnrollmentTokenAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
    ) {}

    /**
     * @param  array<string, mixed>  $specs
     * @return array{node: Node, agent_token: string}
     */
    public function execute(
        string $plainToken,
        string $nodeName,
        string $privateIp,
        ?string $publicIp,
        string $architecture,
        bool $supportsDiskQuota,
        array $specs = [],
        ?string $clientCertSerial = null,
    ): array {
        $hash = hash('sha256', trim($plainToken));

        /** @var array{node: Node, agent_token: string} $result */
        $result = DB::transaction(function () use (
            $hash,
            $nodeName,
            $privateIp,
            $publicIp,
            $architecture,
            $supportsDiskQuota,
            $specs,
            $clientCertSerial,
        ): array {
            $token = NodeEnrollmentToken::query()
                ->where('token_hash', $hash)
                ->lockForUpdate()
                ->first();

            if ($token === null || ! $token->isUsable()) {
                throw ValidationException::withMessages([
                    'token' => ['Enrollment token is invalid, expired, revoked, or already consumed.'],
                ]);
            }

            $agentToken = 'dhagt_'.Str::random(48);

            $trimmedName = trim($nodeName);
            if (! isset($specs['hostname']) || ! is_string($specs['hostname']) || trim($specs['hostname']) === '') {
                $specs['hostname'] = $trimmedName;
            }

            $node = Node::query()->create([
                'workspace_id' => $token->workspace_id,
                'name' => $trimmedName,
                'roles' => $token->preset_roles,
                'max_concurrent_builds' => $token->preset_max_concurrent_builds,
                'mesh_provider' => $token->mesh_provider,
                'private_ip' => $privateIp,
                'public_ip' => $publicIp,
                'enable_direct_edge' => false,
                'is_control_plane' => (bool) $token->preset_is_control_plane,
                'architecture' => $architecture,
                'supports_disk_quota' => $supportsDiskQuota,
                'disk_cleanup_threshold_pct' => 85,
                'status' => 'online',
                'labels' => [],
                'specs' => $specs,
                'agent_token_hash' => hash('sha256', $agentToken),
                'client_cert_serial' => $clientCertSerial,
                'agent_protocol_version' => 1,
                'last_heartbeat_at' => now(),
            ]);

            $token->forceFill([
                'uses_count' => $token->uses_count + 1,
                'used_at' => now(),
            ])->save();

            $this->audit->execute(
                action: 'nodes.enrolled',
                workspaceId: $node->workspace_id,
                targetType: 'node',
                targetId: $node->id,
                metadata: [
                    'name' => $node->name,
                    'private_ip' => $node->private_ip,
                    'mesh_provider' => $node->mesh_provider,
                    'architecture' => $node->architecture,
                ],
                actorType: 'system',
            );

            return [
                'node' => $node,
                'agent_token' => $agentToken,
            ];
        });

        return $result;
    }
}
