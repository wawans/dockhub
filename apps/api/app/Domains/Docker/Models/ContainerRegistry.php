<?php

declare(strict_types=1);

namespace App\Domains\Docker\Models;

use App\Domains\Nodes\Models\Node;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $name
 * @property string $registry_url
 * @property string|null $username
 * @property string|null $password_encrypted
 * @property string|null $description
 * @property bool $is_managed_zot
 * @property string|null $managed_node_id
 * @property bool $is_default_cluster_registry
 * @property string $status
 * @property string|null $container_id
 * @property string|null $container_name
 * @property string|null $volume_name
 * @property list<string>|null $deploy_logs
 * @property string|null $last_error
 */
class ContainerRegistry extends Model
{
    use HasUuid7;

    protected $table = 'container_registries';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'registry_url',
        'username',
        'password_encrypted',
        'description',
        'is_managed_zot',
        'managed_node_id',
        'is_default_cluster_registry',
        'status',
        'container_id',
        'container_name',
        'volume_name',
        'deploy_logs',
        'last_error',
    ];

    /** @var list<string> */
    protected $hidden = [
        'password_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'password_encrypted' => 'encrypted',
            'is_managed_zot' => 'boolean',
            'is_default_cluster_registry' => 'boolean',
            'deploy_logs' => 'array',
        ];
    }

    /**
     * @return BelongsTo<Node, $this>
     */
    public function managedNode(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'managed_node_id');
    }
}
