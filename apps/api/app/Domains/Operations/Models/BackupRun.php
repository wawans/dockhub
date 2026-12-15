<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $backup_policy_id
 * @property string|null $backup_destination_id
 * @property string $destination_name
 * @property string $trigger
 * @property string $retention_tier
 * @property string $status
 * @property string $artifact_format
 * @property string|null $object_key_or_snapshot_id
 * @property string|null $checksum_sha256
 * @property int $size_bytes
 * @property int $duration_ms
 * @property int $attempt
 * @property array<int, string> $log_summary
 * @property Carbon $created_at
 */
class BackupRun extends Model
{
    use HasUuid7;

    protected $table = 'backup_runs';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'backup_policy_id',
        'backup_destination_id',
        'destination_name',
        'trigger',
        'retention_tier',
        'status',
        'artifact_format',
        'object_key_or_snapshot_id',
        'checksum_sha256',
        'size_bytes',
        'duration_ms',
        'attempt',
        'failure_stage',
        'error_message',
        'log_summary',
        'started_at',
        'finished_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'size_bytes' => 'integer',
            'duration_ms' => 'integer',
            'attempt' => 'integer',
            'log_summary' => 'array',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
        ];
    }
}
