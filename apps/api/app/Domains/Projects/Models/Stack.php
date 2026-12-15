<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Nodes\Models\Node;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $environment_id
 * @property string|null $target_node_id
 * @property string $name
 * @property string $slug
 * @property string $source_type
 * @property string $compose_yaml
 * @property string|null $git_repo
 * @property string|null $git_branch
 * @property string $compose_path
 * @property bool $is_adopted
 * @property string|null $template_id
 * @property string|null $template_version
 * @property string $status
 */
class Stack extends Model
{
    use HasUuid7;

    protected $table = 'stacks';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'environment_id',
        'target_node_id',
        'name',
        'slug',
        'source_type',
        'compose_yaml',
        'git_repo',
        'git_branch',
        'compose_path',
        'is_adopted',
        'template_id',
        'template_version',
        'status',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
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
    public function targetNode(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'target_node_id');
    }
}
