<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string|null $node_id
 * @property string|null $project_slug
 * @property string|null $application_id
 * @property string $name
 * @property string $node_name
 * @property string $target_type
 * @property string $target_ref
 * @property string $backup_engine
 * @property array<int, string> $selected_databases
 * @property bool $use_local_temp_buffer
 * @property string $cron_expression
 * @property int $retention_daily
 * @property int $retention_weekly
 * @property int $retention_monthly
 * @property int $max_retries
 * @property bool $is_enabled
 * @property-read Collection<int, BackupDestination> $destinations
 * @property-read Collection<int, BackupRun> $runs
 */
class BackupPolicy extends Model
{
    use HasUuid7;

    protected $table = 'backup_policies';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'node_id',
        'project_slug',
        'application_id',
        'name',
        'node_name',
        'target_type',
        'target_ref',
        'backup_engine',
        'selected_databases',
        'use_local_temp_buffer',
        'cron_expression',
        'retention_daily',
        'retention_weekly',
        'retention_monthly',
        'max_retries',
        'pre_hook',
        'post_hook',
        'is_enabled',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'selected_databases' => 'array',
            'use_local_temp_buffer' => 'boolean',
            'retention_daily' => 'integer',
            'retention_weekly' => 'integer',
            'retention_monthly' => 'integer',
            'max_retries' => 'integer',
            'is_enabled' => 'boolean',
        ];
    }

    /**
     * @return BelongsToMany<BackupDestination, $this>
     */
    public function destinations(): BelongsToMany
    {
        return $this->belongsToMany(
            BackupDestination::class,
            'backup_policy_destinations',
            'backup_policy_id',
            'backup_destination_id',
        );
    }

    /**
     * @return HasMany<BackupRun, $this>
     */
    public function runs(): HasMany
    {
        return $this->hasMany(BackupRun::class, 'backup_policy_id');
    }
}
