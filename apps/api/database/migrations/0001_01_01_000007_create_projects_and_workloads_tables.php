<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('projects', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('slug', 120);
            $table->text('description')->nullable();
            $table->jsonb('canvas_layout')->default('{}');
            $table->timestampsTz();
            $table->softDeletesTz();

            $table->unique(['workspace_id', 'slug']);
        });

        Schema::create('environments', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('project_id')->constrained('projects')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('slug', 120);
            $table->string('docker_network_name', 120);
            $table->timestampsTz();

            $table->unique(['project_id', 'slug']);
        });

        Schema::create('applications', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->foreignUuid('environment_id')->constrained('environments')->cascadeOnDelete();
            $table->foreignUuid('build_node_id')->nullable()->constrained('nodes')->nullOnDelete();
            $table->string('name', 120);
            $table->string('slug', 120);
            $table->string('source_type', 16)->default('git');
            $table->text('git_repo')->nullable();
            $table->string('git_branch', 120)->nullable();
            $table->boolean('is_monorepo')->default(false);
            $table->string('root_directory', 255)->default('/');
            $table->boolean('use_repo_root_context')->default(false);
            $table->jsonb('watch_paths')->default('[]');
            $table->string('build_type', 32)->default('image');
            $table->jsonb('build_config')->default('{}');
            $table->text('compose_yaml')->nullable();
            $table->text('image_ref')->nullable();
            $table->foreignUuid('registry_id')->nullable()->constrained('container_registries')->nullOnDelete();
            $table->integer('exposed_port')->nullable();
            $table->smallInteger('max_retained_releases')->default(3);
            $table->boolean('expose_internal_port')->default(false);
            $table->integer('internal_port')->nullable();
            $table->boolean('available_at_build_time')->default(true);
            $table->jsonb('advanced_config')->default('{}');
            $table->text('deploy_webhook_token_hash')->nullable();
            $table->string('status', 24)->default('pending');
            $table->boolean('is_adopted')->default(false);
            $table->timestampsTz();

            $table->unique(['environment_id', 'slug']);
        });

        Schema::create('application_placements', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('application_id')->constrained('applications')->cascadeOnDelete();
            $table->foreignUuid('node_id')->constrained('nodes')->cascadeOnDelete();
            $table->smallInteger('desired_replicas')->default(1);
            $table->smallInteger('weight')->default(100);
            $table->boolean('is_primary')->default(true);
            $table->timestampsTz();

            $table->unique(['application_id', 'node_id']);
        });

        Schema::create('application_processes', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('application_id')->constrained('applications')->cascadeOnDelete();
            $table->string('type', 24)->default('web');
            $table->string('name', 120);
            $table->text('command')->nullable();
            $table->smallInteger('replicas')->default(1);
            $table->integer('port')->nullable();
            $table->foreignUuid('resource_plan_id')->nullable()->constrained('resource_plans')->nullOnDelete();
            $table->jsonb('custom_limits')->nullable();
            $table->timestampsTz();
        });

        Schema::create('stacks', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->foreignUuid('environment_id')->constrained('environments')->cascadeOnDelete();
            $table->foreignUuid('target_node_id')->nullable()->constrained('nodes')->nullOnDelete();
            $table->string('name', 120);
            $table->string('slug', 120);
            $table->string('source_type', 16)->default('inline');
            $table->text('compose_yaml');
            $table->text('git_repo')->nullable();
            $table->string('git_branch', 120)->nullable();
            $table->string('compose_path', 255)->default('docker-compose.yml');
            $table->boolean('is_adopted')->default(false);
            $table->string('template_id', 120)->nullable();
            $table->string('template_version', 64)->nullable();
            $table->string('status', 24)->default('pending');
            $table->timestampsTz();

            $table->unique(['environment_id', 'slug']);
        });

        Schema::create('env_variables', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('scope_type', 24);
            $table->uuid('scope_id');
            $table->string('key', 255);
            $table->text('value_encrypted');
            $table->boolean('is_secret')->default(true);
            $table->boolean('is_build_time')->default(false);
            $table->timestampsTz();

            $table->unique(['scope_type', 'scope_id', 'key']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('env_variables');
        Schema::dropIfExists('stacks');
        Schema::dropIfExists('application_processes');
        Schema::dropIfExists('application_placements');
        Schema::dropIfExists('applications');
        Schema::dropIfExists('environments');
        Schema::dropIfExists('projects');
    }
};
