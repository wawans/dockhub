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
 * @property string $name
 * @property string $driver
 * @property string $mountpoint
 * @property int $size_bytes
 * @property bool $is_in_use
 * @property array<int, string> $attached_containers
 * @property string|null $managed_environment_id
 * @property Carbon $last_synced_at
 */
class DockerVolume extends Model
{
    use HasUuid7;

    protected $table = 'docker_volumes';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'node_id',
        'name',
        'driver',
        'mountpoint',
        'size_bytes',
        'is_in_use',
        'attached_containers',
        'managed_environment_id',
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
