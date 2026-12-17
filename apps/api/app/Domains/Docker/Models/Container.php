<?php

declare(strict_types=1);

namespace App\Domains\Docker\Models;

use App\Domains\Nodes\Models\Node;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $node_id
 * @property string $docker_container_id
 * @property string $name
 * @property string|null $managed_type
 * @property string|null $managed_id
 * @property string|null $managed_owner
 * @property string $image
 * @property string $state
 * @property string|null $health_status
 * @property string $restart_policy
 * @property string|null $resource_plan_id
 * @property int|null $bound_tailnet_port
 * @property float $cpu_pct
 * @property int $mem_mb
 * @property int $mem_limit_mb
 * @property int $disk_usage_bytes
 * @property array<int, string> $ports
 * @property array<int, string> $mounts
 * @property array<int, string> $networks
 * @property array<string, string> $env_preview
 * @property array<string, string> $labels
 * @property Carbon|null $started_at
 * @property Carbon $last_synced_at
 * @property Carbon $created_at
 */
class Container extends Model
{
    use HasUuid7;

    protected $table = 'containers';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'node_id',
        'docker_container_id',
        'name',
        'managed_type',
        'managed_id',
        'managed_owner',
        'image',
        'state',
        'health_status',
        'restart_policy',
        'resource_plan_id',
        'bound_tailnet_port',
        'cpu_pct',
        'mem_mb',
        'mem_limit_mb',
        'disk_usage_bytes',
        'ports',
        'mounts',
        'networks',
        'env_preview',
        'labels',
        'started_at',
        'last_synced_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'bound_tailnet_port' => 'integer',
            'cpu_pct' => 'float',
            'mem_mb' => 'integer',
            'mem_limit_mb' => 'integer',
            'disk_usage_bytes' => 'integer',
            'ports' => 'array',
            'mounts' => 'array',
            'networks' => 'array',
            'env_preview' => 'array',
            'labels' => 'array',
            'started_at' => 'datetime',
            'last_synced_at' => 'datetime',
        ];
    }

    /** @var list<string> */
    private const CONTROL_PLANE_COMPOSE_SERVICES = [
        'postgres',
        'redis',
        'api',
        'horizon',
        'scheduler',
        'web',
        'hub',
        'traefik',
    ];

    /**
     * Reports whether a Docker label map identifies a protected Dockhub Control Plane container.
     *
     * @param  array<string, mixed>  $labels
     */
    public static function isSystemLabels(array $labels): bool
    {
        $sysFlag = $labels['dockhub.system'] ?? null;
        if ($sysFlag === true || $sysFlag === 'true' || $sysFlag === '1') {
            return true;
        }

        $composeProject = is_string($labels['com.docker.compose.project'] ?? null)
            ? strtolower(trim($labels['com.docker.compose.project']))
            : '';
        $composeService = is_string($labels['com.docker.compose.service'] ?? null)
            ? strtolower(trim($labels['com.docker.compose.service']))
            : '';

        return in_array($composeProject, ['dockhub', 'dockhub-dev'], true)
            && in_array($composeService, self::CONTROL_PLANE_COMPOSE_SERVICES, true);
    }

    public function isSystem(): bool
    {
        return $this->managed_type === 'system' || self::isSystemLabels($this->labels);
    }

    /**
     * @return BelongsTo<Node, $this>
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'node_id');
    }

    /**
     * @return BelongsTo<ResourcePlan, $this>
     */
    public function resourcePlan(): BelongsTo
    {
        return $this->belongsTo(ResourcePlan::class, 'resource_plan_id');
    }
}
