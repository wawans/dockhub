<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Domains\Auth\Models\User;
use App\Domains\Nodes\Actions\CreateEnrollmentTokenAction;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Console\Command;
use Throwable;

final class CreateEnrollmentTokenCommand extends Command
{
    protected $signature = 'dockhub:create-enrollment-token
        {--roles=runtime,builder : Comma-separated node roles (runtime,builder)}
        {--max-concurrent-builds=1 : Max concurrent builds (1-16)}
        {--mesh=custom : Mesh provider (tailscale|headscale|custom)}
        {--ttl=15 : Token expiry in minutes (5-10080)}
        {--reusable : Issue a reusable token instead of a single-use token}
        {--control-plane : Mark the enrolled node as hosting the Dockhub control plane}
        {--raw : Print only the raw enrollment token (for scripts)}
        {--json : Print JSON output}';

    protected $description = 'Create a scoped node enrollment token from the Control Plane host CLI (sanctioned path; no public HTTP endpoint)';

    public function handle(CreateEnrollmentTokenAction $action): int
    {
        $meshProvider = strtolower(trim((string) $this->option('mesh')));
        if (! in_array($meshProvider, ['tailscale', 'headscale', 'custom'], true)) {
            $this->error("Invalid --mesh value '{$meshProvider}'. Use tailscale, headscale, or custom.");

            return self::FAILURE;
        }

        $rawRoles = array_values(array_filter(array_map(
            static fn (string $r): string => strtolower(trim($r)),
            explode(',', (string) $this->option('roles')),
        )));
        $validRoles = array_values(array_unique(array_intersect($rawRoles, ['runtime', 'builder'])));
        if ($validRoles === []) {
            $this->error('At least one valid role is required (runtime, builder).');

            return self::FAILURE;
        }

        $maxBuilds = (int) $this->option('max-concurrent-builds');
        if ($maxBuilds < 1 || $maxBuilds > 16) {
            $this->error('--max-concurrent-builds must be between 1 and 16.');

            return self::FAILURE;
        }

        $ttl = (int) $this->option('ttl');
        if ($ttl < 5 || $ttl > 10080) {
            $this->error('--ttl must be between 5 and 10080 minutes.');

            return self::FAILURE;
        }

        $admin = User::query()->where('is_super_admin', true)->orderBy('created_at')->first();
        if ($admin === null) {
            $this->error('No Super Admin account found. Run dockhub:init-admin first.');

            return self::FAILURE;
        }

        $workspace = Workspace::query()->orderBy('created_at')->first();

        try {
            $created = $action->execute(
                actor: $admin,
                workspaceId: $workspace?->id,
                meshProvider: $meshProvider,
                roles: $validRoles,
                maxConcurrentBuilds: $maxBuilds,
                reusable: (bool) $this->option('reusable'),
                ttlMinutes: $ttl,
                isControlPlane: (bool) $this->option('control-plane'),
            );
        } catch (Throwable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        if ((bool) $this->option('raw')) {
            $this->output->writeln($created['plain_token']);

            return self::SUCCESS;
        }

        if ((bool) $this->option('json')) {
            $this->output->writeln((string) json_encode([
                'id' => $created['record']->id,
                'token' => $created['plain_token'],
                'mesh_provider' => $created['record']->mesh_provider,
                'preset_roles' => $created['record']->preset_roles,
                'preset_max_concurrent_builds' => $created['record']->preset_max_concurrent_builds,
                'preset_is_control_plane' => $created['record']->preset_is_control_plane,
                'reusable' => $created['record']->max_uses === null,
                'expires_at' => $created['record']->expires_at->toIso8601String(),
                'install_command' => $created['install_command'],
            ], JSON_UNESCAPED_SLASHES));

            return self::SUCCESS;
        }

        $this->info("Enrollment token created ({$created['record']->id})");
        $this->line("Token      : {$created['plain_token']}");
        $this->line('Roles      : '.implode(', ', $created['record']->preset_roles));
        $this->line("Expires at : {$created['record']->expires_at->toIso8601String()}");
        $this->line("Command    : {$created['install_command']}");

        return self::SUCCESS;
    }
}
