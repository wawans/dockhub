<?php

declare(strict_types=1);

namespace App\Domains\Docker\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $name
 * @property string $slug
 * @property int|null $cpu_millicores
 * @property int|null $memory_mb
 * @property int|null $memory_swap_mb
 * @property int|null $pids_limit
 * @property int|null $disk_limit_mb
 * @property int $log_max_size_mb
 * @property int $log_max_files
 * @property bool $is_default
 * @property bool $is_system
 */
class ResourcePlan extends Model
{
    use HasUuid7;

    protected $table = 'resource_plans';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'slug',
        'cpu_millicores',
        'memory_mb',
        'memory_swap_mb',
        'pids_limit',
        'disk_limit_mb',
        'log_max_size_mb',
        'log_max_files',
        'is_default',
        'is_system',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'cpu_millicores' => 'integer',
            'memory_mb' => 'integer',
            'memory_swap_mb' => 'integer',
            'pids_limit' => 'integer',
            'disk_limit_mb' => 'integer',
            'log_max_size_mb' => 'integer',
            'log_max_files' => 'integer',
            'is_default' => 'boolean',
            'is_system' => 'boolean',
        ];
    }

    public function isUnlimited(): bool
    {
        return $this->cpu_millicores === null
            && $this->memory_mb === null
            && $this->pids_limit === null
            && $this->disk_limit_mb === null;
    }
}
