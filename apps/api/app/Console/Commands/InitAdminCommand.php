<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Domains\Auth\Actions\InitAdminAction;
use Illuminate\Console\Command;
use Throwable;

final class InitAdminCommand extends Command
{
    protected $signature = 'dockhub:init-admin
        {--name= : Super Admin display name}
        {--email= : Super Admin email address}
        {--password= : Super Admin password (omitting prompts interactively without echo)}
        {--password-stdin : Read Super Admin password from stdin (avoids exposing password in process list)}';

    protected $description = 'Bootstrap the first Dockhub Super Admin account and Default Workspace (no public /setup route)';

    public function handle(InitAdminAction $action): int
    {
        $name = (string) ($this->option('name') ?: $this->ask('Super Admin name', 'Administrator'));
        $email = (string) ($this->option('email') ?: $this->ask('Super Admin email'));
        $password = (string) ($this->option('password') ?: '');

        if ($password === '' && (bool) $this->option('password-stdin')) {
            $stdin = file_get_contents('php://stdin');
            $password = is_string($stdin) ? rtrim($stdin, "\r\n") : '';
        }

        if ($password === '') {
            $password = (string) $this->secret('Super Admin password (min 8 characters)');
            $confirmation = (string) $this->secret('Confirm password');
            if ($password !== $confirmation) {
                $this->error('Passwords do not match.');

                return self::FAILURE;
            }
        }

        try {
            $user = $action->execute($name, $email, $password);
            $this->info("Super Admin created: {$user->email} ({$user->id})");

            return self::SUCCESS;
        } catch (Throwable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
    }
}
