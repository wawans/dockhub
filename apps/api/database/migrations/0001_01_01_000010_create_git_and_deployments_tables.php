<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('git_connections', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('provider', 24); // github_app | ssh_key
            $table->string('name', 120);
            $table->string('account_or_host', 255);
            $table->string('installation_id', 120)->nullable();
            $table->text('credentials_encrypted')->nullable();
            $table->string('public_key_preview', 255)->nullable();
            $table->string('status', 24)->default('connected');
            $table->timestampsTz();
        });

        Schema::create('deployments', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('target_type', 24)->default('application');
            $table->uuid('target_id');
            $table->string('project_slug', 120)->nullable();
            $table->uuid('environment_id')->nullable();
            $table->string('environment_name', 64)->default('production');
            $table->string('app_name', 120);
            $table->foreignUuid('build_node_id')->nullable()->constrained('nodes')->nullOnDelete();
            $table->string('build_node_name', 120)->default('builder-01');
            $table->string('target_node_name', 120)->default('worker-01');
            $table->string('trigger', 24)->default('manual'); // manual | git_push | webhook | rollback | api
            $table->string('commit_sha', 64)->nullable();
            $table->text('commit_message')->nullable();
            $table->text('image_tag')->nullable();
            $table->string('image_digest', 128)->nullable();
            $table->string('status', 24)->default('running');
            $table->integer('duration_ms')->default(0);
            $table->boolean('is_pinned')->default(false);
            $table->boolean('is_active')->default(false);
            $table->timestampTz('pruned_at')->nullable();
            $table->jsonb('logs')->default('[]');
            $table->foreignUuid('triggered_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('finished_at')->nullable();
            $table->timestampsTz();
        });

        DB::statement('CREATE INDEX deployments_active_unpruned_idx ON deployments (target_type, target_id, created_at DESC) WHERE pruned_at IS NULL');
    }

    public function down(): void
    {
        Schema::dropIfExists('deployments');
        Schema::dropIfExists('git_connections');
    }
};
