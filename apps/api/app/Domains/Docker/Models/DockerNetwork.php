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
 * @property string $docker_network_id
 * @property string $name
 * @property string $driver
 * @property string|null $subnet
 * @property bool $internal_only
 * @property bool $is_managed
 * @property bool $is_in_use
 * @property array<int, string> $attached_containers
 * @property Carbon $last_synced_at
 */
class DockerNetwork extends Model
{
    use HasUuid7;

    protected $table = 'docker_networks';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'node_id',
        'docker_network_id',
        'name',
        'driver',
        'subnet',
        'internal_only',
        'is_managed',
        'is_in_use',
        'attached_containers',
        'last_synced_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'internal_only' => 'boolean',
            'is_managed' => 'boolean',
            'is_in_use' => 'boolean',
            'attached_containers' => 'array',
            'last_synced_at' => 'datetime',
        ];
    }

    /**
     * @return BelongsTo<Node, $this>
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'node_id');
    }
}
