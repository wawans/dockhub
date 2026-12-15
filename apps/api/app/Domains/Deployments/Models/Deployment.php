<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $target_type
 * @property string $target_id
 * @property string|null $project_slug
 * @property string|null $environment_id
 * @property string $environment_name
 * @property string $app_name
 * @property string|null $build_node_id
 * @property string $build_node_name
 * @property string $target_node_name
 * @property string $trigger
 * @property string|null $commit_sha
 * @property string|null $commit_message
 * @property string|null $image_tag
 * @property string|null $image_digest
 * @property string $status
 * @property int $duration_ms
 * @property bool $is_pinned
 * @property bool $is_active
 * @property Carbon|null $pruned_at
 * @property array<int, string> $logs
 * @property string|null $triggered_by
 * @property Carbon|null $started_at
 * @property Carbon|null $finished_at
 * @property Carbon $created_at
 */
class Deployment extends Model
{
    use HasUuid7;

    protected $table = 'deployments';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'target_type',
        'target_id',
        'project_slug',
        'environment_id',
        'environment_name',
        'app_name',
        'build_node_id',
        'build_node_name',
        'target_node_name',
        'trigger',
        'commit_sha',
        'commit_message',
        'image_tag',
        'image_digest',
        'status',
        'duration_ms',
        'is_pinned',
        'is_active',
        'pruned_at',
        'logs',
        'triggered_by',
        'started_at',
        'finished_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'duration_ms' => 'integer',
            'is_pinned' => 'boolean',
            'is_active' => 'boolean',
            'pruned_at' => 'datetime',
            'logs' => 'array',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
        ];
    }
}
