<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string|null $project_slug
 * @property string|null $application_id
 * @property string $target_type
 * @property string|null $target_id
 * @property string $target_label
 * @property string $name
 * @property string $cron_expression
 * @property string $command
 * @property string $execution_mode
 * @property int $timeout_seconds
 * @property bool $without_overlapping
 * @property bool $is_enabled
 * @property Carbon $created_at
 * @property-read Collection<int, ScheduledTaskRun> $runs
 */
class ScheduledTask extends Model
{
    use HasUuid7;

    protected $table = 'scheduled_tasks';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'project_slug',
        'application_id',
        'target_type',
        'target_id',
        'target_label',
        'name',
        'cron_expression',
        'command',
        'execution_mode',
        'timeout_seconds',
        'without_overlapping',
        'is_enabled',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'timeout_seconds' => 'integer',
            'without_overlapping' => 'boolean',
            'is_enabled' => 'boolean',
        ];
    }

    /**
     * @return HasMany<ScheduledTaskRun, $this>
     */
    public function runs(): HasMany
    {
        return $this->hasMany(ScheduledTaskRun::class, 'scheduled_task_id');
    }
}
