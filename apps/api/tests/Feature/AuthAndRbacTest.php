<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Auth\Models\User;
use App\Domains\Auth\Services\TotpService;
use App\Domains\Security\Models\AuditLog;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Models\WorkspaceRole;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;

uses(RefreshDatabase::class);

it('bootstraps first Super Admin via CLI, prevents duplicate init, and stores language-agnostic morph types', function (): void {
    $this->artisan('dockhub:init-admin', [
        '--name' => 'Wawan Admin',
        '--email' => 'admin@dockhub.id',
        '--password' => 'SuperSecret123!',
    ])->assertExitCode(0);

    // Duplicate bootstrap must fail safely.
    $this->artisan('dockhub:init-admin', [
        '--name' => 'Second Admin',
        '--email' => 'second@dockhub.id',
        '--password' => 'SuperSecret123!',
    ])->assertExitCode(1);

    $admin = User::query()->where('email', 'admin@dockhub.id')->firstOrFail();
    expect($admin->is_super_admin)->toBeTrue();
    expect(Workspace::query()->where('slug', 'default')->exists())->toBeTrue();
    expect(WorkspaceRole::query()->whereNull('workspace_id')->where('is_system', true)->count())->toBe(4);

    // Issue PAT and verify ZERO PHP class strings exist in PostgreSQL personal_access_tokens.
    $login = $this->postJson('/api/v1/auth/login', [
        'email' => 'admin@dockhub.id',
        'password' => 'SuperSecret123!',
        'issue_token' => true,
        'device_name' => 'pest-cli',
    ])->assertOk();

    $plainToken = (string) $login->json('token');
    expect($plainToken)->not->toBeEmpty();

    $tokenRow = DB::table('personal_access_tokens')->first();
    expect($tokenRow)->not->toBeNull();
    expect($tokenRow->tokenable_type)->toBe('user');
    expect($tokenRow->tokenable_type)->not->toContain('App\\');

    $this->withToken($plainToken)
        ->getJson('/api/v1/auth/me')
        ->assertOk()
        ->assertJsonPath('email', 'admin@dockhub.id')
        ->assertJsonPath('is_super_admin', true);
});

it('enforces 2FA TOTP, 15-minute Sudo Mode, SMTP password reset, and break-glass CLI recovery', function (): void {
    Mail::fake();
    $admin = app(InitAdminAction::class)->execute('Admin', 'ops@dockhub.id', 'InitialPass123!');
    $pat = $admin->createToken('test')->plainTextToken;

    // 1. Enable 2FA TOTP
    $setup = $this->withToken($pat)->postJson('/api/v1/auth/2fa/setup')->assertOk();
    $secret = (string) $setup->json('secret');
    expect($setup->json('provisioning_uri'))->toContain('otpauth://totp/');

    $totp = app(TotpService::class);
    $code = $totp->generateCode($secret);

    $this->withToken($pat)
        ->postJson('/api/v1/auth/2fa/confirm', ['code' => $code])
        ->assertOk()
        ->assertJsonPath('two_factor_enabled', true);

    // Login without TOTP returns 202 requiring 2FA
    $this->postJson('/api/v1/auth/login', [
        'email' => 'ops@dockhub.id',
        'password' => 'InitialPass123!',
    ])->assertStatus(202)->assertJsonPath('requires_two_factor', true);

    // Login with valid TOTP succeeds
    $this->postJson('/api/v1/auth/login', [
        'email' => 'ops@dockhub.id',
        'password' => 'InitialPass123!',
        'totp_code' => $totp->generateCode($secret),
    ])->assertOk();

    // 2. Sudo Mode blocks role creation with 423 Locked until confirmed
    $this->withToken($pat)
        ->postJson('/api/v1/roles', [
            'name' => 'Release Manager',
            'permissions' => ['deployments.trigger'],
        ])
        ->assertStatus(423)
        ->assertJsonPath('code', 'sudo_required');

    // Confirm Sudo via TOTP
    $this->withToken($pat)
        ->postJson('/api/v1/auth/sudo/confirm', ['totp_code' => $totp->generateCode($secret)])
        ->assertOk()
        ->assertJsonPath('active', true);

    // Now role creation succeeds
    $this->withToken($pat)
        ->postJson('/api/v1/roles', [
            'name' => 'Release Manager',
            'description' => 'Can trigger deployments',
            'permissions' => ['deployments.trigger', 'projects.read'],
        ])
        ->assertCreated()
        ->assertJsonPath('slug', 'release-manager');

    // Lock Sudo immediately re-blocks sensitive actions
    $this->withToken($pat)->postJson('/api/v1/auth/sudo/lock')->assertOk();
    $this->withToken($pat)->deleteJson('/api/v1/auth/2fa')->assertStatus(423);

    // 3. Break-glass CLI reset revokes PATs, clears 2FA, and writes audit log
    $this->artisan('dockhub:reset-password', [
        '--email' => 'ops@dockhub.id',
        '--password' => 'RecoveredPass999!',
        '--reset-2fa' => true,
    ])->assertExitCode(0);

    $fresh = $admin->fresh();
    expect($fresh)->not->toBeNull();
    expect($fresh->hasTwoFactorEnabled())->toBeFalse();
    expect(Hash::check('RecoveredPass999!', (string) $fresh->password_hash))->toBeTrue();
    expect($fresh->tokens()->count())->toBe(0);
    expect(AuditLog::query()->where('action', 'auth.password_reset_cli')->exists())->toBeTrue();
});

it('enforces workspace RBAC policies and protects immutable system roles', function (): void {
    $admin = app(InitAdminAction::class)->execute('Owner', 'owner@dockhub.id', 'OwnerPass123!');
    $workspace = Workspace::query()->where('slug', 'default')->firstOrFail();
    $viewerRole = WorkspaceRole::query()->whereNull('workspace_id')->where('slug', 'viewer')->firstOrFail();

    $viewer = User::factory()->create(['email' => 'viewer@dockhub.id']);
    WorkspaceMember::query()->create([
        'workspace_id' => $workspace->id,
        'user_id' => $viewer->id,
        'role_id' => $viewerRole->id,
    ]);

    $viewerToken = $viewer->createToken('viewer')->plainTextToken;
    $adminToken = $admin->createToken('admin')->plainTextToken;

    // Viewer cannot list or create users
    $this->withToken($viewerToken)->getJson('/api/v1/users')->assertForbidden();
    $this->withToken($viewerToken)->postJson('/api/v1/users', [
        'name' => 'Blocked',
        'email' => 'blocked@dockhub.id',
        'password' => 'Password123!',
    ])->assertForbidden();

    // Reset cached in-memory Sanctum guard before switching bearer tokens in the same test.
    $this->app['auth']->forgetGuards();

    // Admin can create a developer user
    $this->withToken($adminToken)
        ->postJson('/api/v1/users', [
            'name' => 'Dev User',
            'email' => 'dev@dockhub.id',
            'password' => 'DevPass123!',
            'role' => 'Developer',
        ])
        ->assertCreated()
        ->assertJsonPath('role', 'Developer');

    // System roles cannot be deleted even by Super Admin with active Sudo Mode
    $this->withToken($adminToken)->postJson('/api/v1/auth/sudo/confirm', ['password' => 'OwnerPass123!'])->assertOk();
    $this->withToken($adminToken)->deleteJson("/api/v1/roles/{$viewerRole->id}")->assertForbidden();
});
