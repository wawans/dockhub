<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Models\Node;
use App\Domains\Security\Models\AuditLog;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Models\WorkspaceRole;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

it('issues single-use 30s stream tickets with RBAC enforcement and atomic consumption', function (): void {
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin@dockhub.id', 'AdminPass123!');
    $adminToken = $admin->createToken('admin')->plainTextToken;

    $workspace = Workspace::query()->firstOrFail();
    $viewerRole = WorkspaceRole::query()
        ->where('slug', 'viewer')
        ->firstOrFail();

    $viewer = User::query()->create([
        'name' => 'Read Only Viewer',
        'email' => 'viewer@dockhub.id',
        'password' => 'ViewerPass123!',
        'is_super_admin' => false,
    ]);
    WorkspaceMember::query()->create([
        'workspace_id' => $workspace->id,
        'user_id' => $viewer->id,
        'role_id' => $viewerRole->id,
    ]);
    $viewerToken = $viewer->createToken('viewer')->plainTextToken;

    $node = Node::query()->create([
        'name' => 'sg-term-01',
        'private_ip' => '100.64.0.20',
        'roles' => ['runtime'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'term-node-secret'),
    ]);

    // 1. Viewer can request container_logs ticket (containers.read), but NOT container_exec or host_terminal
    $this->withToken($viewerToken)
        ->postJson('/api/v1/streams/tickets', [
            'kind' => 'container_logs',
            'node_id' => $node->id,
            'container_id' => 'c-123456',
        ])
        ->assertCreated()
        ->assertJsonPath('expires_in_seconds', 30);

    $this->withToken($viewerToken)
        ->postJson('/api/v1/streams/tickets', [
            'kind' => 'container_exec',
            'node_id' => $node->id,
            'container_id' => 'c-123456',
            'shell' => '/bin/sh',
        ])
        ->assertForbidden();

    $this->withToken($viewerToken)
        ->postJson('/api/v1/streams/tickets', [
            'kind' => 'host_terminal',
            'node_id' => $node->id,
            'shell' => '/bin/bash',
        ])
        ->assertForbidden();

    // 2. Super Admin can issue host_terminal ticket and hub consumes it atomically ONCE
    $this->app['auth']->forgetGuards();
    $ticketRes = $this->withToken($adminToken)
        ->postJson('/api/v1/streams/tickets', [
            'kind' => 'host_terminal',
            'node_id' => $node->id,
            'shell' => '/bin/bash',
        ])
        ->assertCreated();

    $ticket = (string) $ticketRes->json('ticket');
    expect($ticket)->toStartWith('dhst_');
    expect((string) $ticketRes->json('ws_url'))->toBe("/ws/stream?ticket={$ticket}");

    // Bad hub secret is rejected
    $this->withHeader('X-Dockhub-Hub-Secret', 'wrong-secret')
        ->postJson('/api/v1/internal/hub/streams/consume', ['ticket' => $ticket])
        ->assertUnauthorized();

    $hubSecret = (string) config('dockhub.hub_internal_secret');

    // First atomic consumption succeeds
    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson('/api/v1/internal/hub/streams/consume', ['ticket' => $ticket])
        ->assertOk()
        ->assertJsonPath('valid', true)
        ->assertJsonPath('session.kind', 'host_terminal')
        ->assertJsonPath('session.node_id', $node->id);

    // Replay of the exact same ticket MUST fail (single-use)
    $this->withHeader('X-Dockhub-Hub-Secret', $hubSecret)
        ->postJson('/api/v1/internal/hub/streams/consume', ['ticket' => $ticket])
        ->assertUnauthorized();

    // Audit log recorded
    expect(AuditLog::query()->where('action', 'stream.host_terminal.ticket_issued')->exists())->toBeTrue();
});
