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
 * @property string $docker_image_id
 * @property string $repository
 * @property string $tag
 * @property string|null $digest
 * @property int $size_bytes
 * @property string $architecture
 * @property bool $is_in_use
 * @property bool $is_dangling
 * @property int $containers_count
 * @property array<int, string> $used_by_containers
 * @property string $registry_source
 * @property array<int, string> $exposed_ports
 * @property int $layers_count
 * @property Carbon|null $created_on_host_at
 * @property Carbon $last_synced_at
 */
class DockerImage extends Model
{
    use HasUuid7;

    protected $table = 'docker_images';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'node_id',
        'docker_image_id',
        'repository',
        'tag',
        'digest',
        'size_bytes',
        'architecture',
        'is_in_use',
        'is_dangling',
        'containers_count',
        'used_by_containers',
        'registry_source',
        'exposed_ports',
        'layers_count',
        'created_on_host_at',
        'last_synced_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'size_bytes' => 'integer',
            'is_in_use' => 'boolean',
            'is_dangling' => 'boolean',
            'containers_count' => 'integer',
            'used_by_containers' => 'array',
            'exposed_ports' => 'array',
            'layers_count' => 'integer',
            'created_on_host_at' => 'datetime',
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
