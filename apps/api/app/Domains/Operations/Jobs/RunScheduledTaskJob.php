<?php

declare(strict_types=1);

namespace App\Domains\Operations\Jobs;

use App\Domains\Docker\Models\Container;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\HubClient;
use App\Domains\Operations\Models\ScheduledTask;
use App\Domains\Operations\Models\ScheduledTaskRun;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\EnvVariable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use RuntimeException;

/**
 * Horizon queued job executing an application scheduled task inside the target container via HubClient.
 */
final class RunScheduledTaskJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public function __construct(
        public readonly string $scheduledTaskId,
        public readonly string $trigger = 'scheduled',
    ) {}

    public function handle(HubClient $hub): void
    {
        $task = ScheduledTask::query()->find($this->scheduledTaskId);
        if ($task === null || ! $task->is_enabled) {
            return;
        }

        $started = now();
        $run = ScheduledTaskRun::query()->create([
            'scheduled_task_id' => $task->id,
            'trigger' => $this->trigger,
            'status' => 'running',
            'exit_code' => 0,
            'duration_ms' => 0,
            'started_at' => $started,
        ]);

        [$node, $targetId, $imageRef] = $this->resolveExecutionTarget($task);
        if ($node === null) {
            $run->forceFill([
                'status' => 'failed',
                'exit_code' => 125,
                'duration_ms' => (int) $started->diffInMilliseconds(now()),
                'finished_at' => now(),
            ])->save();

            return;
        }

        $secrets = [];
        if ($task->application_id !== null) {
            $envRows = EnvVariable::query()
                ->where('scope_type', 'application')
                ->where('scope_id', $task->application_id)
                ->where('is_secret', true)
                ->get();
            foreach ($envRows as $row) {
                $val = (string) $row->value_encrypted;
                if (strlen($val) >= 4) {
                    $secrets[] = $val;
                }
            }
        }

        $timeout = min(600, max(15, $task->timeout_seconds > 0 ? $task->timeout_seconds : 60));

        try {
            $res = $hub->dispatchCommand(
                nodeId: $node->id,
                type: 'run_scheduled_task',
                payload: [
                    'mode' => $task->execution_mode,
                    'target_id' => $targetId,
                    'image_ref' => $imageRef,
                    'command' => $task->command,
                    'timeout_seconds' => $timeout,
                    'secrets' => $secrets,
                ],
                timeoutSeconds: $timeout + 5,
                requireConnected: false,
            );

            if ($res === null) {
                $run->forceFill([
                    'status' => 'failed',
                    'exit_code' => 125,
                    'duration_ms' => (int) $started->diffInMilliseconds(now()),
                    'finished_at' => now(),
                ])->save();

                return;
            }

            $meta = is_array($res['meta'] ?? null) ? $res['meta'] : [];
            $exitCode = (int) ($meta['exit_code'] ?? 0);
            $durationMs = isset($meta['duration_ms'])
                ? max(0, (int) $meta['duration_ms'])
                : (int) $started->diffInMilliseconds(now());

            $run->forceFill([
                'status' => $exitCode === 0 ? 'healthy' : 'failed',
                'exit_code' => $exitCode,
                'duration_ms' => $durationMs,
                'finished_at' => now(),
            ])->save();
        } catch (RuntimeException) {
            $run->forceFill([
                'status' => 'failed',
                'exit_code' => 1,
                'duration_ms' => (int) $started->diffInMilliseconds(now()),
                'finished_at' => now(),
            ])->save();
        }
    }

    /**
     * @return array{0: ?Node, 1: string, 2: string}
     */
    private function resolveExecutionTarget(ScheduledTask $task): array
    {
        $container = Container::query()
            ->with('node')
            ->where(function ($q) use ($task): void {
                $q->where('name', $task->target_label)
                    ->orWhere('docker_container_id', $task->target_label);
            })
            ->orderByRaw("CASE WHEN state = 'running' THEN 0 ELSE 1 END")
            ->first();

        if ($container !== null && $container->node !== null) {
            return [$container->node, $container->docker_container_id, $container->image];
        }

        if ($task->application_id !== null) {
            $appContainer = Container::query()
                ->with('node')
                ->where('managed_type', 'application')
                ->where('managed_id', $task->application_id)
                ->orderByRaw("CASE WHEN state = 'running' THEN 0 ELSE 1 END")
                ->first();
            if ($appContainer !== null && $appContainer->node !== null) {
                return [$appContainer->node, $appContainer->docker_container_id, $appContainer->image];
            }

            $app = Application::query()->with('placements.node')->find($task->application_id);
            $placement = $app?->placements->firstWhere('is_primary', true) ?? $app?->placements->first();
            if ($app !== null && $placement !== null && $placement->node !== null) {
                return [$placement->node, $task->target_label, (string) ($app->image_ref ?? '')];
            }
        }

        return [null, $task->target_label, ''];
    }
}
