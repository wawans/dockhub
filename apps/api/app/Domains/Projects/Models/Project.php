<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $name
 * @property string $slug
 * @property string|null $description
 * @property array<string, mixed> $canvas_layout
 */
class Project extends Model
{
    use HasUuid7, SoftDeletes;

    protected $table = 'projects';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'slug',
        'description',
        'canvas_layout',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'canvas_layout' => 'array',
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
     * @return HasMany<Environment, $this>
     */
    public function environments(): HasMany
    {
        return $this->hasMany(Environment::class, 'project_id');
    }
}
