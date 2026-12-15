<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Models\NodeMetric;
use App\Domains\Operations\Models\AlertRule;
use App\Domains\Operations\Models\NotificationChannel;
use App\Domains\Operations\Models\ScheduledTask;
use App\Domains\Operations\Models\SecuritySetting;
use App\Domains\Operations\Services\SmtpMailerService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\DashboardAccessPolicyService;
use App\Domains\Security\Services\SsrfGuard;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use App\Domains\Workspaces\Enums\Permission;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Cron\CronExpression;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Throwable;

final class OperationsController extends Controller
{
    /** @var list<string> */
    private const NOTIFICATION_SECRET_KEYS = [
        'password',
        'secret',
        'botToken',
        'bot_token',
        'signingSecret',
        'signing_secret',
    ];

    public function listScheduledTasks(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::ProjectsRead)) {
            abort(403, 'Insufficient permissions to view scheduled tasks.');
        }

        $tasks = ScheduledTask::query()
            ->with(['runs' => fn ($q) => $q->orderByDesc('id')->limit(1)])
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (ScheduledTask $t): array => $this->formatScheduledTask($t))
            ->values();

        return response()->json(['data' => $tasks]);
    }

    public function createScheduledTask(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SchedulerManage)) {
            abort(403, 'Insufficient permissions to create scheduled tasks.');
        }

        $validated = $request->validate([
            'project_slug' => ['nullable', 'string', 'max:120'],
            'app_id' => ['nullable', 'uuid'],
            'name' => ['required', 'string', 'max:120'],
            'target' => ['required', 'string', 'max:255'],
            'cron' => ['required', 'string', 'max:64'],
            'command' => ['required', 'string', 'max:2000'],
            'mode' => ['required', 'in:docker_exec,ephemeral_container'],
            'is_enabled' => ['sometimes', 'boolean'],
        ]);

        if (! CronExpression::isValidExpression(trim((string) $validated['cron']))) {
            throw ValidationException::withMessages([
                'cron' => ['Invalid 5-field cron expression (expected: minute hour day month weekday).'],
            ]);
        }

        $task = ScheduledTask::query()->create([
            'workspace_id' => $workspace->id,
            'project_slug' => isset($validated['project_slug']) ? (string) $validated['project_slug'] : null,
            'application_id' => isset($validated['app_id']) ? (string) $validated['app_id'] : null,
            'target_type' => 'container',
            'target_label' => trim((string) $validated['target']),
            'name' => trim((string) $validated['name']),
            'cron_expression' => trim((string) $validated['cron']),
            'command' => trim((string) $validated['command']),
            'execution_mode' => (string) $validated['mode'],
            'is_enabled' => (bool) ($validated['is_enabled'] ?? true),
        ]);
        $task->load('runs');

        $audit->execute(
            action: 'scheduler.task_created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'scheduled_task',
            targetId: $task->id,
            metadata: ['name' => $task->name, 'cron' => $task->cron_expression],
        );

        return response()->json($this->formatScheduledTask($task), 201);
    }

    public function updateScheduledTask(
        Request $request,
        ScheduledTask $task,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SchedulerManage)) {
            abort(403, 'Insufficient permissions to update scheduled tasks.');
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'target' => ['sometimes', 'string', 'max:255'],
            'cron' => ['sometimes', 'string', 'max:64'],
            'command' => ['sometimes', 'string', 'max:2000'],
            'mode' => ['sometimes', 'in:docker_exec,ephemeral_container'],
            'is_enabled' => ['sometimes', 'boolean'],
        ]);

        $updates = [];
        if (isset($validated['name'])) {
            $updates['name'] = trim((string) $validated['name']);
        }
        if (isset($validated['target'])) {
            $updates['target_label'] = trim((string) $validated['target']);
        }
        if (isset($validated['cron'])) {
            $cronExpr = trim((string) $validated['cron']);
            if (! CronExpression::isValidExpression($cronExpr)) {
                throw ValidationException::withMessages([
                    'cron' => ['Invalid 5-field cron expression (expected: minute hour day month weekday).'],
                ]);
            }
            $updates['cron_expression'] = $cronExpr;
        }
        if (isset($validated['command'])) {
            $updates['command'] = trim((string) $validated['command']);
        }
        if (isset($validated['mode'])) {
            $updates['execution_mode'] = (string) $validated['mode'];
        }
        if (array_key_exists('is_enabled', $validated)) {
            $updates['is_enabled'] = (bool) $validated['is_enabled'];
        }

        if ($updates !== []) {
            $task->forceFill($updates)->save();
        }
        $task->load('runs');

        $audit->execute(
            action: 'scheduler.task_updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'scheduled_task',
            targetId: $task->id,
            metadata: ['name' => $task->name],
        );

        return response()->json($this->formatScheduledTask($task));
    }

    public function deleteScheduledTask(
        Request $request,
        ScheduledTask $task,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SchedulerManage)) {
            abort(403, 'Insufficient permissions to delete scheduled tasks.');
        }

        $id = $task->id;
        $name = $task->name;
        $task->delete();

        $audit->execute(
            action: 'scheduler.task_deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'scheduled_task',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function listNotificationChannels(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to view notification channels.');
        }

        $channels = NotificationChannel::query()
            ->where(function ($q) use ($workspace): void {
                $q->whereNull('workspace_id');
                if ($workspace !== null) {
                    $q->orWhere('workspace_id', $workspace->id);
                }
            })
            ->orderByDesc('is_system_mailer')
            ->orderBy('name')
            ->get()
            ->map(fn (NotificationChannel $c): array => $this->formatNotificationChannel($c))
            ->values();

        return response()->json(['data' => $channels]);
    }

    public function createNotificationChannel(
        Request $request,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to create notification channels.');
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'type' => ['required', 'in:smtp,telegram,discord,slack,webhook'],
            'provider_preset' => ['nullable', 'in:custom,gmail,resend,mailgun,postmark,brevo'],
            'target_summary' => ['nullable', 'string', 'max:255'],
            'config' => ['required', 'array'],
            'is_system_mailer' => ['sometimes', 'boolean'],
            'is_enabled' => ['sometimes', 'boolean'],
        ]);

        $config = is_array($validated['config']) ? $validated['config'] : [];
        if (isset($config['webhookUrl']) && is_string($config['webhookUrl']) && trim($config['webhookUrl']) !== '') {
            try {
                $ssrf->assertAllowedUrl($config['webhookUrl']);
            } catch (InvalidArgumentException $e) {
                throw ValidationException::withMessages(['config' => [$e->getMessage()]]);
            }
        }

        if ((bool) ($validated['is_system_mailer'] ?? false)) {
            NotificationChannel::query()->update(['is_system_mailer' => false]);
        }

        $channel = NotificationChannel::query()->create([
            'workspace_id' => $workspace->id,
            'name' => trim((string) $validated['name']),
            'type' => (string) $validated['type'],
            'provider_preset' => isset($validated['provider_preset']) ? (string) $validated['provider_preset'] : null,
            'target_summary' => trim((string) ($validated['target_summary'] ?? '')),
            'config_encrypted' => json_encode($config, JSON_THROW_ON_ERROR),
            'is_system_mailer' => (bool) ($validated['is_system_mailer'] ?? false),
            'is_enabled' => (bool) ($validated['is_enabled'] ?? true),
        ]);

        $audit->execute(
            action: 'notification_channels.created',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'notification_channel',
            targetId: $channel->id,
            metadata: ['name' => $channel->name, 'type' => $channel->type],
        );

        return response()->json($this->formatNotificationChannel($channel), 201);
    }

    public function updateNotificationChannel(
        Request $request,
        NotificationChannel $channel,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to update notification channels.');
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'provider_preset' => ['sometimes', 'nullable', 'in:custom,gmail,resend,mailgun,postmark,brevo'],
            'target_summary' => ['sometimes', 'string', 'max:255'],
            'config' => ['sometimes', 'array'],
            'is_system_mailer' => ['sometimes', 'boolean'],
            'is_enabled' => ['sometimes', 'boolean'],
        ]);

        $updates = [];
        if (isset($validated['name'])) {
            $updates['name'] = trim((string) $validated['name']);
        }
        if (array_key_exists('provider_preset', $validated)) {
            $updates['provider_preset'] = isset($validated['provider_preset']) ? (string) $validated['provider_preset'] : null;
        }
        if (isset($validated['target_summary'])) {
            $updates['target_summary'] = trim((string) $validated['target_summary']);
        }
        if (isset($validated['config']) && is_array($validated['config'])) {
            $existingCfg = json_decode($channel->config_encrypted, true);
            if (! is_array($existingCfg)) {
                $existingCfg = [];
            }
            $merged = $validated['config'];
            if (isset($merged['webhookUrl']) && is_string($merged['webhookUrl']) && trim($merged['webhookUrl']) !== '') {
                try {
                    $ssrf->assertAllowedUrl($merged['webhookUrl']);
                } catch (InvalidArgumentException $e) {
                    throw ValidationException::withMessages(['config' => [$e->getMessage()]]);
                }
            }
            foreach (self::NOTIFICATION_SECRET_KEYS as $secretKey) {
                $incoming = $merged[$secretKey] ?? null;
                if (($incoming === null || trim((string) $incoming) === '') && isset($existingCfg[$secretKey]) && (string) $existingCfg[$secretKey] !== '') {
                    $merged[$secretKey] = $existingCfg[$secretKey];
                }
            }
            $updates['config_encrypted'] = json_encode($merged, JSON_THROW_ON_ERROR);
        }
        if (array_key_exists('is_system_mailer', $validated)) {
            if ((bool) $validated['is_system_mailer']) {
                NotificationChannel::query()->where('id', '!=', $channel->id)->update(['is_system_mailer' => false]);
            }
            $updates['is_system_mailer'] = (bool) $validated['is_system_mailer'];
        }
        if (array_key_exists('is_enabled', $validated)) {
            $updates['is_enabled'] = (bool) $validated['is_enabled'];
        }

        if ($updates !== []) {
            $channel->forceFill($updates)->save();
        }

        $audit->execute(
            action: 'notification_channels.updated',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'notification_channel',
            targetId: $channel->id,
            metadata: ['name' => $channel->name],
        );

        return response()->json($this->formatNotificationChannel($channel));
    }

    public function deleteNotificationChannel(
        Request $request,
        NotificationChannel $channel,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if ($workspace === null || ! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to delete notification channels.');
        }

        $id = $channel->id;
        $name = $channel->name;
        $channel->delete();

        $audit->execute(
            action: 'notification_channels.deleted',
            actor: $actor,
            workspaceId: $workspace->id,
            targetType: 'notification_channel',
            targetId: $id,
            metadata: ['name' => $name],
        );

        return response()->json(null, 204);
    }

    public function testSmtpDraft(
        Request $request,
        WorkspacePermissionResolver $resolver,
        SmtpMailerService $mailer,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to test SMTP settings.');
        }

        $validated = $request->validate([
            'channel_id' => ['nullable', 'uuid'],
            'host' => ['required', 'string', 'max:255'],
            'port' => ['required', 'integer', 'min:1', 'max:65535'],
            'encryption' => ['required', 'in:ssl,tls,none'],
            'username' => ['nullable', 'string', 'max:255'],
            'password' => ['nullable', 'string', 'max:2048'],
            'from_name' => ['nullable', 'string', 'max:120'],
            'from_address' => ['required', 'email', 'max:255'],
            'recipient_email' => ['nullable', 'email', 'max:255'],
        ]);

        $password = isset($validated['password']) && (string) $validated['password'] !== ''
            ? (string) $validated['password']
            : null;

        $storedChannel = null;
        if (isset($validated['channel_id']) && is_string($validated['channel_id']) && $validated['channel_id'] !== '') {
            $storedChannel = NotificationChannel::query()->find($validated['channel_id']);
        } else {
            $storedChannel = NotificationChannel::query()
                ->where('type', 'smtp')
                ->where('is_system_mailer', true)
                ->first();
        }

        if ($password === null && $storedChannel !== null) {
            $storedCfg = json_decode($storedChannel->config_encrypted, true);
            if (is_array($storedCfg) && isset($storedCfg['password']) && (string) $storedCfg['password'] !== '') {
                $password = (string) $storedCfg['password'];
            }
        }

        $recipient = isset($validated['recipient_email']) && trim((string) $validated['recipient_email']) !== ''
            ? trim((string) $validated['recipient_email'])
            : $actor->email;

        $smtpCfg = [
            'host' => trim((string) $validated['host']),
            'port' => (int) $validated['port'],
            'encryption' => (string) $validated['encryption'],
            'username' => isset($validated['username']) ? trim((string) $validated['username']) : null,
            'password' => $password,
            'fromName' => isset($validated['from_name']) ? trim((string) $validated['from_name']) : 'Dockhub',
            'fromAddress' => trim((string) $validated['from_address']),
        ];

        $ok = true;
        $message = "Delivered test email via {$smtpCfg['host']}:{$smtpCfg['port']} to {$recipient}.";

        if (! app()->environment('testing')) {
            try {
                $mailer->sendRaw(
                    rawConfig: $smtpCfg,
                    toEmail: $recipient,
                    subject: '[Dockhub] Test SMTP Email',
                    body: 'Dockhub live SMTP test delivered at '.now()->toIso8601String()."\n\nHost: {$smtpCfg['host']}:{$smtpCfg['port']} ({$smtpCfg['encryption']})",
                );
            } catch (Throwable $e) {
                $ok = false;
                $message = "Delivery failed: {$e->getMessage()}";
            }
        }

        if ($storedChannel !== null) {
            $storedChannel->forceFill([
                'last_tested_at' => now(),
                'last_test_status' => $ok ? 'healthy' : 'error',
            ])->save();
        }

        return response()->json([
            'ok' => $ok,
            'recipient' => $recipient,
            'message' => $message,
        ]);
    }

    public function testNotificationChannel(
        Request $request,
        NotificationChannel $channel,
        WorkspacePermissionResolver $resolver,
        SsrfGuard $ssrf,
        SmtpMailerService $mailer,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to test notification channels.');
        }

        $validated = $request->validate([
            'recipient_email' => ['nullable', 'email', 'max:255'],
        ]);
        $recipient = isset($validated['recipient_email']) && trim((string) $validated['recipient_email']) !== ''
            ? trim((string) $validated['recipient_email'])
            : $actor->email;

        $cfg = json_decode($channel->config_encrypted, true);
        if (! is_array($cfg)) {
            $cfg = [];
        }

        $ok = true;
        $message = $channel->type === 'smtp'
            ? "Test email dispatched via '{$channel->name}' to {$recipient}."
            : "Test notification dispatched via '{$channel->name}'.";

        $timestamp = now()->toIso8601String();
        $alertText = "Dockhub test notification from channel '{$channel->name}' ({$timestamp})";

        try {
            if ($channel->type === 'smtp') {
                if (! app()->environment('testing')) {
                    $normalized = $mailer->normalizeConfig($cfg);
                    $mailer->sendRaw(
                        rawConfig: $cfg,
                        toEmail: $recipient,
                        subject: "[Dockhub] Test Notification — {$channel->name}",
                        body: "Dockhub live SMTP test from channel '{$channel->name}' at {$timestamp}",
                    );
                    $message = "Delivered real test email via {$normalized['host']}:{$normalized['port']} to {$recipient}.";
                }
            } elseif ($channel->type === 'telegram') {
                $botToken = trim((string) ($cfg['botToken'] ?? $cfg['bot_token'] ?? ''));
                $chatId = trim((string) ($cfg['chatId'] ?? $cfg['chat_id'] ?? ''));
                if ($botToken === '' || $chatId === '') {
                    throw new InvalidArgumentException('Telegram Bot Token and Chat ID are required.');
                }
                $resp = Http::timeout(8)->post("https://api.telegram.org/bot{$botToken}/sendMessage", [
                    'chat_id' => $chatId,
                    'text' => $alertText,
                    'disable_web_page_preview' => true,
                ]);
                $ok = $resp->successful() && $resp->json('ok') === true;
                $desc = is_string($resp->json('description')) ? $resp->json('description') : "HTTP {$resp->status()}";
                $message = $ok
                    ? "Telegram message delivered to chat {$chatId}."
                    : "Telegram delivery failed: {$desc}.";
            } elseif ($channel->type === 'discord') {
                $webhookUrl = trim((string) ($cfg['webhookUrl'] ?? $cfg['webhook_url'] ?? ''));
                if ($webhookUrl === '') {
                    throw new InvalidArgumentException('Discord Webhook URL is required.');
                }
                $ssrf->assertAllowedUrl($webhookUrl);
                $resp = Http::timeout(8)->post($webhookUrl, [
                    'content' => "**Dockhub** — {$alertText}",
                ]);
                $ok = $resp->successful();
                $message = $ok
                    ? "Discord notification delivered (HTTP {$resp->status()})."
                    : "Discord delivery failed with HTTP {$resp->status()}.";
            } elseif ($channel->type === 'slack') {
                $webhookUrl = trim((string) ($cfg['webhookUrl'] ?? $cfg['webhook_url'] ?? ''));
                if ($webhookUrl === '') {
                    throw new InvalidArgumentException('Slack Webhook URL is required.');
                }
                $ssrf->assertAllowedUrl($webhookUrl);
                $resp = Http::timeout(8)->post($webhookUrl, [
                    'text' => $alertText,
                ]);
                $ok = $resp->successful();
                $message = $ok
                    ? "Slack notification delivered (HTTP {$resp->status()})."
                    : "Slack delivery failed with HTTP {$resp->status()}.";
            } elseif ($channel->type === 'webhook') {
                $webhookUrl = trim((string) ($cfg['webhookUrl'] ?? $cfg['webhook_url'] ?? ''));
                if ($webhookUrl === '') {
                    throw new InvalidArgumentException('Webhook endpoint URL is required.');
                }
                $ssrf->assertAllowedUrl($webhookUrl);
                $payload = [
                    'event' => 'dockhub.test_notification',
                    'channel' => $channel->name,
                    'message' => $alertText,
                    'timestamp' => $timestamp,
                ];
                $rawBody = json_encode($payload, JSON_THROW_ON_ERROR);
                $headers = [
                    'Content-Type' => 'application/json',
                    'X-Dockhub-Event' => 'dockhub.test_notification',
                ];
                $signingSecret = trim((string) ($cfg['signingSecret'] ?? $cfg['signing_secret'] ?? ''));
                if ($signingSecret !== '') {
                    $headers['X-Dockhub-Signature-256'] = 'sha256='.hash_hmac('sha256', $rawBody, $signingSecret);
                }
                $resp = Http::timeout(8)
                    ->withHeaders($headers)
                    ->withBody($rawBody, 'application/json')
                    ->post($webhookUrl);
                $ok = $resp->successful();
                $message = $ok
                    ? "Webhook responded with HTTP {$resp->status()}."
                    : "Webhook failed with HTTP {$resp->status()}.";
            }
        } catch (Throwable $e) {
            $ok = false;
            $message = "Delivery failed: {$e->getMessage()}";
        }

        $channel->forceFill([
            'last_tested_at' => now(),
            'last_test_status' => $ok ? 'healthy' : 'error',
        ])->save();

        return response()->json([
            'ok' => $ok,
            'recipient' => $channel->type === 'smtp' ? $recipient : null,
            'message' => $message,
        ]);
    }

    public function getSecuritySettings(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to view security settings.');
        }

        $setting = $this->resolveSecuritySetting($workspace?->id);

        return response()->json($this->formatSecuritySetting($setting));
    }

    public function updateSecuritySettings(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
        DashboardAccessPolicyService $policyService,
        InstanceSettingsResolver $instanceSettings,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::SettingsManage)) {
            abort(403, 'Insufficient permissions to update security settings.');
        }

        $validated = $request->validate([
            'dashboard_access_mode' => ['sometimes', 'in:public,ip_allowlist,mesh_only'],
            'allowed_cidrs' => ['sometimes', 'array'],
            'allowed_cidrs.*' => ['string', 'max:64'],
            'include_encryption_key_in_backup' => ['sometimes', 'boolean'],
        ]);

        if (isset($validated['allowed_cidrs']) && is_array($validated['allowed_cidrs'])) {
            foreach ($validated['allowed_cidrs'] as $cidr) {
                if (! DashboardAccessPolicyService::isValidIpOrCidr((string) $cidr)) {
                    throw ValidationException::withMessages([
                        'allowed_cidrs' => ["Invalid IP or CIDR entry: '{$cidr}'."],
                    ]);
                }
            }
        }

        $setting = $this->resolveSecuritySetting($workspace?->id);
        $updates = [];
        if (isset($validated['dashboard_access_mode'])) {
            $updates['dashboard_access_mode'] = (string) $validated['dashboard_access_mode'];
        }
        if (isset($validated['allowed_cidrs']) && is_array($validated['allowed_cidrs'])) {
            $updates['allowed_cidrs'] = array_values(array_map('strval', $validated['allowed_cidrs']));
        }
        if (array_key_exists('include_encryption_key_in_backup', $validated)) {
            $updates['include_encryption_key_in_backup'] = (bool) $validated['include_encryption_key_in_backup'];
        }

        if ($updates !== []) {
            $setting->forceFill($updates)->save();
            $policyService->invalidateCache();
            $effective = $instanceSettings->effective();
            if ($effective['sync_traefik_panel_config']) {
                $instanceSettings->syncPanelTraefikConfig($effective['panel_url']);
            }
        }

        $audit->execute(
            action: 'security_settings.updated',
            actor: $actor,
            workspaceId: $workspace?->id,
            targetType: 'security_setting',
            targetId: $setting->id,
            metadata: ['dashboard_access_mode' => $setting->dashboard_access_mode],
        );

        return response()->json($this->formatSecuritySetting($setting));
    }

    public function listMetrics(
        Request $request,
        WorkspacePermissionResolver $resolver,
        InstanceSettingsResolver $instanceSettings,
    ): JsonResponse {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::NodesRead)) {
            abort(403, 'Insufficient permissions to view metrics.');
        }

        $tz = trim($instanceSettings->effective()['timezone']) ?: 'UTC';
        $range = (string) $request->query('range', '1h');
        $nodeId = trim((string) $request->query('node_id', ''));
        $since = match ($range) {
            '7d' => now()->subDays(7),
            '24h' => now()->subHours(24),
            default => now()->subHour(),
        };
        $timeFormat = $range === '7d' ? 'm-d H:i' : 'H:i:s';

        $rows = NodeMetric::query()
            ->where('ts', '>=', $since)
            ->when($nodeId !== '', fn ($q) => $q->where('node_id', $nodeId))
            ->orderByDesc('ts')
            ->limit(120)
            ->get()
            ->reverse()
            ->values();

        if ($nodeId === '' && $rows->count() > 1) {
            $points = $rows
                ->groupBy(static fn (NodeMetric $m): string => $m->ts->copy()->timezone($tz)->format($range === '7d' ? 'm-d H:i' : 'H:i'))
                ->map(static function ($group, string $bucket): array {
                    $cpu = round((float) $group->avg('cpu_pct'), 1);
                    $ramPct = round((float) $group->avg(static fn (NodeMetric $m): float => $m->mem_total_bytes > 0 ? ($m->mem_used_bytes / $m->mem_total_bytes) * 100 : 0.0), 1);
                    $diskPct = round((float) $group->avg(static fn (NodeMetric $m): float => $m->disk_total_bytes > 0 ? ($m->disk_used_bytes / $m->disk_total_bytes) * 100 : 0.0), 1);
                    $netMbps = round((float) $group->avg(static fn (NodeMetric $m): float => ($m->net_rx_bps + $m->net_tx_bps) / (1024 * 1024)), 2);

                    return [
                        'time' => $bucket,
                        'cpu_pct' => $cpu,
                        'ram_pct' => $ramPct,
                        'disk_pct' => $diskPct,
                        'net_mbps' => $netMbps,
                    ];
                })
                ->values();
        } else {
            $points = $rows
                ->map(static fn (NodeMetric $m): array => [
                    'time' => $m->ts->copy()->timezone($tz)->format($timeFormat),
                    'cpu_pct' => round($m->cpu_pct, 1),
                    'ram_pct' => $m->mem_total_bytes > 0 ? round(($m->mem_used_bytes / $m->mem_total_bytes) * 100, 1) : 0.0,
                    'disk_pct' => $m->disk_total_bytes > 0 ? round(($m->disk_used_bytes / $m->disk_total_bytes) * 100, 1) : 0.0,
                    'net_mbps' => round(($m->net_rx_bps + $m->net_tx_bps) / (1024 * 1024), 2),
                ])
                ->values();
        }

        return response()->json([
            'data' => $points,
            'timezone' => $tz,
        ]);
    }

    public function listAlertRules(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $actor = $this->actor($request);
        $workspace = $resolver->resolveActiveWorkspace($actor, $request->header('X-Workspace-Id'));
        if (! $resolver->hasPermission($actor, $workspace, Permission::NodesRead)) {
            abort(403, 'Insufficient permissions to view alert rules.');
        }

        $rules = AlertRule::query()
            ->when($workspace !== null, fn ($q) => $q->where('workspace_id', $workspace->id))
            ->orderBy('name')
            ->get()
            ->map(static fn (AlertRule $r): array => [
                'id' => $r->id,
                'rule' => $r->name,
                'event_type' => $r->event_type,
                'channels' => $r->channels_summary,
                'cooldown' => "{$r->cooldown_minutes}m",
                'enabled' => $r->is_enabled,
            ])
            ->values();

        return response()->json(['data' => $rules]);
    }

    public function listTemplates(Request $request): JsonResponse
    {
        $this->actor($request);

        return response()->json([
            'data' => [
                ['id' => 'tpl-postgres', 'name' => 'PostgreSQL 17', 'category' => 'Database', 'desc' => 'Managed PostgreSQL 17 with automated backup presets'],
                ['id' => 'tpl-valkey', 'name' => 'Valkey 8 Cache', 'category' => 'Cache', 'desc' => 'High-performance Redis-compatible cache & queue broker'],
                ['id' => 'tpl-meilisearch', 'name' => 'Meilisearch', 'category' => 'Search', 'desc' => 'Lightning-fast full-text search engine'],
                ['id' => 'tpl-uptime-kuma', 'name' => 'Uptime Kuma', 'category' => 'Monitoring', 'desc' => 'Self-hosted uptime monitoring dashboard'],
            ],
        ]);
    }

    private function resolveSecuritySetting(?string $workspaceId): SecuritySetting
    {
        $existing = SecuritySetting::query()
            ->when($workspaceId !== null, fn ($q) => $q->where('workspace_id', $workspaceId))
            ->first();

        if ($existing !== null) {
            return $existing;
        }

        $recoveryKey = 'base64:'.base64_encode(random_bytes(32));

        return SecuritySetting::query()->create([
            'workspace_id' => $workspaceId,
            'dashboard_access_mode' => 'public',
            'allowed_cidrs' => ['100.64.0.0/10'],
            'include_encryption_key_in_backup' => false,
            'recovery_key_encrypted' => $recoveryKey,
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatScheduledTask(ScheduledTask $t): array
    {
        $last = $t->runs->first();

        return [
            'id' => $t->id,
            'project_slug' => $t->project_slug,
            'app_id' => $t->application_id,
            'name' => $t->name,
            'target' => $t->target_label,
            'cron' => $t->cron_expression,
            'command' => $t->command,
            'mode' => $t->execution_mode,
            'is_enabled' => $t->is_enabled,
            'last_status' => $last !== null ? $last->status : 'pending',
            'last_exit_code' => $last !== null ? $last->exit_code : 0,
            'last_duration' => $last !== null ? round($last->duration_ms / 1000, 1).'s' : '0s',
            'last_run_at' => $last !== null && $last->finished_at !== null ? $last->finished_at->diffForHumans() : 'Never',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatNotificationChannel(NotificationChannel $c): array
    {
        $cfg = json_decode($c->config_encrypted, true);
        $safeConfig = [];
        $hasSecret = false;

        if (is_array($cfg)) {
            foreach ($cfg as $key => $val) {
                $strKey = (string) $key;
                if (in_array($strKey, self::NOTIFICATION_SECRET_KEYS, true)) {
                    if ($val !== null && (string) $val !== '') {
                        $hasSecret = true;
                    }

                    continue;
                }
                $safeConfig[$strKey] = $val;
            }
        }

        return [
            'id' => $c->id,
            'name' => $c->name,
            'type' => $c->type,
            'provider_preset' => $c->provider_preset,
            'target_summary' => $c->target_summary,
            'config' => $safeConfig,
            'has_secret' => $hasSecret,
            'is_system_mailer' => $c->is_system_mailer,
            'is_enabled' => $c->is_enabled,
            'last_tested_at' => $c->last_tested_at !== null ? $c->last_tested_at->diffForHumans() : null,
            'last_test_status' => $c->last_test_status,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatSecuritySetting(SecuritySetting $s): array
    {
        $full = $s->recovery_key_encrypted;
        $preview = strlen($full) > 14 ? substr($full, 0, 10).'••••••••'.substr($full, -4) : '••••••••';

        return [
            'dashboard_access_mode' => $s->dashboard_access_mode,
            'allowed_cidrs' => $s->allowed_cidrs,
            'include_encryption_key_in_backup' => $s->include_encryption_key_in_backup,
            'recovery_key_preview' => $preview,
            'recovery_key_full' => $full,
            'updated_at' => $s->updated_at->toIso8601String(),
        ];
    }

    private function actor(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        return $user;
    }
}
