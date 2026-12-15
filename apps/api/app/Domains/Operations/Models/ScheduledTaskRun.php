<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $scheduled_task_id
 * @property string $trigger
 * @property string $status
 * @property int $exit_code
 * @property int $duration_ms
 * @property Carbon|null $finished_at
 */
class ScheduledTaskRun extends Model
{
    use HasUuid7;

    protected $table = 'scheduled_task_runs';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'scheduled_task_id',
        'trigger',
        'status',
        'exit_code',
        'duration_ms',
        'log_path',
        'started_at',
        'finished_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'exit_code' => 'integer',
            'duration_ms' => 'integer',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
        ];
    }
}
