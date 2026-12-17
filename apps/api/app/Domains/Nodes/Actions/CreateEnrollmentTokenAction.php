<?php

declare(strict_types=1);

namespace App\Domains\Nodes\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Models\NodeEnrollmentToken;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use Illuminate\Support\Str;

final class CreateEnrollmentTokenAction
{
    public function __construct(
        private readonly RecordAuditLogAction $audit,
        private readonly InstanceSettingsResolver $settings,
    ) {}

    /**
     * @param  list<string>  $roles
     * @return array{record: NodeEnrollmentToken, plain_token: string, install_command: string}
     */
    public function execute(
        User $actor,
        ?string $workspaceId,
        string $meshProvider,
        array $roles,
        int $maxConcurrentBuilds,
        bool $reusable = false,
        int $ttlMinutes = 15,
        bool $isControlPlane = false,
    ): array {
        $plainToken = 'dhenr_'.Str::random(40);
        $record = NodeEnrollmentToken::query()->create([
            'workspace_id' => $workspaceId,
            'token_hash' => hash('sha256', $plainToken),
            'mesh_provider' => $meshProvider,
            'preset_roles' => array_values(array_unique($roles)),
            'preset_max_concurrent_builds' => max(1, min(16, $maxConcurrentBuilds)),
            'preset_is_control_plane' => $isControlPlane,
            'max_uses' => $reusable ? null : 1,
            'uses_count' => 0,
            'expires_at' => now()->addMinutes(max(5, min(10080, $ttlMinutes))),
            'created_by' => $actor->id,
        ]);

        $controlPlaneUrl = $this->settings->panelUrl();
        $hubMeshAddr = $this->settings->hubMeshAddr();
        $meshFlag = escapeshellarg($meshProvider);
        $tokenFlag = escapeshellarg($plainToken);
        $hubFlag = escapeshellarg($hubMeshAddr);
        $installCommand = "curl -fsSL {$controlPlaneUrl}/install-agent.sh | sudo bash -s -- --api-url={$controlPlaneUrl} --hub-addr={$hubFlag} --mesh={$meshFlag} --token={$tokenFlag}";

        $this->audit->execute(
            action: 'nodes.enrollment_token_created',
            actor: $actor,
            workspaceId: $workspaceId,
            targetType: 'node_enrollment_token',
            targetId: $record->id,
            metadata: [
                'mesh_provider' => $meshProvider,
                'roles' => $record->preset_roles,
                'reusable' => $reusable,
            ],
        );

        return [
            'record' => $record,
            'plain_token' => $plainToken,
            'install_command' => $installCommand,
        ];
    }
}
