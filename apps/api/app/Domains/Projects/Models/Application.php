<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Deployments\Models\GitConnection;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Nodes\Models\Node;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $environment_id
 * @property string|null $build_node_id
 * @property string $name
 * @property string $slug
 * @property string $source_type
 * @property string|null $git_connection_id
 * @property string|null $git_repo
 * @property string|null $git_branch
 * @property bool $is_monorepo
 * @property string $root_directory
 * @property bool $use_repo_root_context
 * @property array<int, string> $watch_paths
 * @property string $build_type
 * @property array<string, mixed> $build_config
 * @property string|null $compose_yaml
 * @property string|null $image_ref
 * @property string|null $registry_id
 * @property int|null $exposed_port
 * @property int $max_retained_releases
 * @property bool $expose_internal_port
 * @property int|null $internal_port
 * @property bool $available_at_build_time
 * @property array<string, mixed> $advanced_config
 * @property string|null $deploy_webhook_token_hash
 * @property string $status
 * @property bool $is_adopted
 */
class Application extends Model
{
    use HasUuid7;

    protected $table = 'applications';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'environment_id',
        'build_node_id',
        'name',
        'slug',
        'source_type',
        'git_connection_id',
        'git_repo',
        'git_branch',
        'is_monorepo',
        'root_directory',
        'use_repo_root_context',
        'watch_paths',
        'build_type',
        'build_config',
        'compose_yaml',
        'image_ref',
        'registry_id',
        'exposed_port',
        'max_retained_releases',
        'expose_internal_port',
        'internal_port',
        'available_at_build_time',
        'advanced_config',
        'deploy_webhook_token_hash',
        'status',
        'is_adopted',
    ];

    /** @var list<string> */
    protected $hidden = [
        'deploy_webhook_token_hash',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'is_monorepo' => 'boolean',
            'use_repo_root_context' => 'boolean',
            'watch_paths' => 'array',
            'build_config' => 'array',
            'exposed_port' => 'integer',
            'max_retained_releases' => 'integer',
            'expose_internal_port' => 'boolean',
            'internal_port' => 'integer',
            'available_at_build_time' => 'boolean',
            'advanced_config' => 'array',
            'is_adopted' => 'boolean',
        ];
    }

    /**
     * @return BelongsTo<Environment, $this>
     */
    public function environment(): BelongsTo
    {
        return $this->belongsTo(Environment::class, 'environment_id');
    }

    /**
     * @return BelongsTo<Node, $this>
     */
    public function buildNode(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'build_node_id');
    }

    /**
     * @return HasMany<ApplicationPlacement, $this>
     */
    public function placements(): HasMany
    {
        return $this->hasMany(ApplicationPlacement::class, 'application_id');
    }

    /**
     * @return BelongsTo<GitConnection, $this>
     */
    public function gitConnection(): BelongsTo
    {
        return $this->belongsTo(GitConnection::class, 'git_connection_id');
    }

    /**
     * @return BelongsTo<ContainerRegistry, $this>
     */
    public function registry(): BelongsTo
    {
        return $this->belongsTo(ContainerRegistry::class, 'registry_id');
    }

    /**
     * @return HasMany<ApplicationProcess, $this>
     */
    public function processes(): HasMany
    {
        return $this->hasMany(ApplicationProcess::class, 'application_id');
    }
}
