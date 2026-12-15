<?php

declare(strict_types=1);

namespace App\Domains\Security\Actions;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Models\AuditLog;
use Illuminate\Http\Request;

final class RecordAuditLogAction
{
    /** @var list<string> */
    private const SENSITIVE_KEYS = [
        'password',
        'password_hash',
        'secret',
        'client_secret',
        'token',
        'access_key',
        'secret_key',
        'private_key',
        'totp',
    ];

    /**
     * @param  array<string, mixed>  $metadata
     */
    public function execute(
        string $action,
        ?User $actor = null,
        ?string $workspaceId = null,
        ?string $targetType = null,
        ?string $targetId = null,
        array $metadata = [],
        string $actorType = 'user',
        ?Request $request = null,
    ): AuditLog {
        $req = $request ?? (app()->bound('request') ? request() : null);

        return AuditLog::query()->create([
            'workspace_id' => $workspaceId,
            'actor_user_id' => $actor?->id,
            'actor_type' => $actorType,
            'action' => $action,
            'target_type' => $targetType,
            'target_id' => $targetId,
            'ip_address' => $req?->ip(),
            'user_agent' => $req?->userAgent(),
            'metadata' => $this->scrubMetadata($metadata),
            'created_at' => now(),
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function scrubMetadata(array $data): array
    {
        $clean = [];
        foreach ($data as $key => $value) {
            $lower = strtolower((string) $key);
            $isSensitive = false;
            foreach (self::SENSITIVE_KEYS as $needle) {
                if (str_contains($lower, $needle)) {
                    $isSensitive = true;
                    break;
                }
            }

            if ($isSensitive) {
                $clean[$key] = '***REDACTED***';
            } elseif (is_array($value)) {
                /** @var array<string, mixed> $nested */
                $nested = $value;
                $clean[$key] = $this->scrubMetadata($nested);
            } else {
                $clean[$key] = $value;
            }
        }

        return $clean;
    }
}
