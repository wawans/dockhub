<?php

declare(strict_types=1);

namespace App\Domains\Nodes\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $name
 * @property array<int, string> $roles
 * @property int $max_concurrent_builds
 * @property string $mesh_provider
 * @property string $private_ip
 * @property string|null $public_ip
 * @property bool $enable_direct_edge
 * @property bool $is_control_plane
 * @property string $architecture
 * @property bool $supports_disk_quota
 * @property int $disk_cleanup_threshold_pct
 * @property string $status
 * @property array<string, mixed> $labels
 * @property array<string, mixed> $specs
 * @property string $agent_token_hash
 * @property string|null $client_cert_serial
 * @property int $agent_protocol_version
 * @property Carbon|null $last_heartbeat_at
 * @property Carbon $created_at
 * @property Carbon $updated_at
 * @property Carbon|null $deleted_at
 */
class Node extends Model
{
    use HasUuid7, SoftDeletes;

    protected $table = 'nodes';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'roles',
        'max_concurrent_builds',
        'mesh_provider',
        'private_ip',
        'public_ip',
        'enable_direct_edge',
        'is_control_plane',
        'architecture',
        'supports_disk_quota',
        'disk_cleanup_threshold_pct',
        'status',
        'labels',
        'specs',
        'agent_token_hash',
        'client_cert_serial',
        'agent_protocol_version',
        'last_heartbeat_at',
    ];

    /** @var list<string> */
    protected $hidden = [
        'agent_token_hash',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'roles' => 'array',
            'max_concurrent_builds' => 'integer',
            'enable_direct_edge' => 'boolean',
            'is_control_plane' => 'boolean',
            'supports_disk_quota' => 'boolean',
            'disk_cleanup_threshold_pct' => 'integer',
            'labels' => 'array',
            'specs' => 'array',
            'agent_protocol_version' => 'integer',
            'last_heartbeat_at' => 'datetime',
        ];
    }

    /**
     * @return BelongsTo<Workspace, $this>
     */
    public function workspace(): BelongsTo
    {
        return $this->belongsTo(Workspace::class, 'workspace_id');
    }

    /**
     * @return HasMany<NodeMetric, $this>
     */
    public function metrics(): HasMany
    {
        return $this->hasMany(NodeMetric::class, 'node_id');
    }
}
