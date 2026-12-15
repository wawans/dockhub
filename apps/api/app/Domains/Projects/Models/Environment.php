<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * @property string $id
 * @property string $project_id
 * @property string $name
 * @property string $slug
 * @property string $docker_network_name
 */
class Environment extends Model
{
    use HasUuid7;

    protected $table = 'environments';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'project_id',
        'name',
        'slug',
        'docker_network_name',
    ];

    /**
     * @return BelongsTo<Project, $this>
     */
    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class, 'project_id');
    }

    /**
     * @return HasMany<Application, $this>
     */
    public function applications(): HasMany
    {
        return $this->hasMany(Application::class, 'environment_id');
    }

    /**
     * @return HasMany<Stack, $this>
     */
    public function stacks(): HasMany
    {
        return $this->hasMany(Stack::class, 'environment_id');
    }
}
