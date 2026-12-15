<?php

declare(strict_types=1);

use App\Domains\Operations\Jobs\RunBackupJob;
use App\Domains\Operations\Jobs\RunScheduledTaskJob;
use App\Domains\Operations\Models\BackupPolicy;
use App\Domains\Operations\Models\BackupRun;
use App\Domains\Operations\Models\ScheduledTask;
use App\Domains\Operations\Services\BackupPathBuilder;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use Cron\CronExpression;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schedule;

/*
|--------------------------------------------------------------------------
| Dockhub Live Control Plane Scheduler
|--------------------------------------------------------------------------
| Evaluates due Application Scheduled Tasks and Automated Backup Policies
| every minute in the Control Plane timezone (Settings -> General) and
| dispatches them onto Laravel Horizon with Redis locks.
*/
Schedule::call(static function (): void {
    $timezone = trim(app(InstanceSettingsResolver::class)->effective()['timezone']) ?: 'UTC';
    $now = now($timezone);

    ScheduledTask::query()
        ->where('is_enabled', true)
        ->each(static function (ScheduledTask $task) use ($now): void {
            if (! CronExpression::isValidExpression($task->cron_expression)) {
                return;
            }
            $expr = new CronExpression($task->cron_expression);
            if (! $expr->isDue($now)) {
                return;
            }
            $lockKey = "dockhub:cron:task:{$task->id}:".$now->format('YmdHi');
            if ($task->without_overlapping && ! Cache::add($lockKey, true, 55)) {
                return;
            }
            RunScheduledTaskJob::dispatch($task->id, 'scheduled');
        });

    BackupPolicy::query()
        ->with('destinations')
        ->where('is_enabled', true)
        ->each(static function (BackupPolicy $policy) use ($now): void {
            if (! CronExpression::isValidExpression($policy->cron_expression)) {
                return;
            }
            $expr = new CronExpression($policy->cron_expression);
            if (! $expr->isDue($now)) {
                return;
            }
            $lockKey = "dockhub:cron:backup:{$policy->id}:".$now->format('YmdHi');
            if (! Cache::add($lockKey, true, 55)) {
                return;
            }

            $destinations = $policy->destinations;
            if ($destinations->isEmpty()) {
                return;
            }

            $databases = BackupPathBuilder::targetDatabases($policy);
            foreach ($destinations as $dest) {
                foreach ($databases as $db) {
                    $format = BackupPathBuilder::formatFor($policy->backup_engine, $db);
                    $objectKey = $policy->backup_engine === 'restic_volume'
                        ? BackupPathBuilder::resticRepoPath($dest, $policy)
                        : BackupPathBuilder::databaseObjectKey($dest, $policy, $db, $now, 'scheduled');

                    $run = BackupRun::query()->create([
                        'backup_policy_id' => $policy->id,
                        'backup_destination_id' => $dest->id,
                        'destination_name' => $dest->name,
                        'trigger' => 'scheduled',
                        'retention_tier' => 'daily',
                        'status' => 'queued',
                        'artifact_format' => $format,
                        'object_key_or_snapshot_id' => $objectKey,
                        'size_bytes' => 0,
                        'duration_ms' => 0,
                        'attempt' => 1,
                        'log_summary' => ["[scheduler] Queued scheduled {$policy->backup_engine} backup -> {$objectKey}"],
                    ]);
                    RunBackupJob::dispatch($run->id, $db !== '' ? $db : null);
                }
            }
        });
})->everyMinute()->name('dockhub:evaluate-schedules');
