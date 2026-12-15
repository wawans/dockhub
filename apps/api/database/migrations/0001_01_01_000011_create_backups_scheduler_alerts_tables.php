<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('backup_destinations', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('provider_preset', 24)->default('custom'); // custom|aws|b2|r2|oci|minio
            $table->text('endpoint_url');
            $table->string('region', 64)->default('us-east-1');
            $table->string('bucket', 255);
            $table->string('prefix', 255)->default('');
            $table->boolean('path_style')->default(false);
            $table->text('access_key_encrypted');
            $table->text('secret_key_encrypted');
            $table->text('restic_password_encrypted')->nullable();
            $table->boolean('is_default')->default(false);
            $table->timestampTz('last_tested_at')->nullable();
            $table->string('last_test_status', 24)->nullable();
            $table->timestampsTz();
        });

        Schema::create('backup_policies', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->foreignUuid('node_id')->nullable()->constrained('nodes')->nullOnDelete();
            $table->string('project_slug', 120)->nullable();
            $table->uuid('application_id')->nullable();
            $table->string('name', 120);
            $table->string('node_name', 120)->default('worker-01');
            $table->string('target_type', 24)->default('db_container');
            $table->string('target_ref', 255);
            $table->string('backup_engine', 24); // pg_dump|mysqldump|mongodump|redis_rdb|restic_volume
            $table->jsonb('selected_databases')->default('[]');
            $table->boolean('use_local_temp_buffer')->default(false);
            $table->string('cron_expression', 64)->default('0 2 * * *');
            $table->smallInteger('retention_daily')->default(7);
            $table->smallInteger('retention_weekly')->default(4);
            $table->smallInteger('retention_monthly')->default(3);
            $table->smallInteger('max_retries')->default(2);
            $table->text('pre_hook')->nullable();
            $table->text('post_hook')->nullable();
            $table->boolean('is_enabled')->default(true);
            $table->timestampsTz();
        });

        Schema::create('backup_policy_destinations', function (Blueprint $table): void {
            $table->foreignUuid('backup_policy_id')->constrained('backup_policies')->cascadeOnDelete();
            $table->foreignUuid('backup_destination_id')->constrained('backup_destinations')->cascadeOnDelete();
            $table->timestampTz('created_at')->useCurrent();

            $table->primary(['backup_policy_id', 'backup_destination_id']);
        });

        Schema::create('backup_runs', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('backup_policy_id')->constrained('backup_policies')->cascadeOnDelete();
            $table->foreignUuid('backup_destination_id')->nullable()->constrained('backup_destinations')->nullOnDelete();
            $table->string('destination_name', 120)->default('Default S3');
            $table->string('trigger', 24)->default('manual'); // manual|scheduled|pre_restore
            $table->string('retention_tier', 24)->default('manual'); // daily|weekly|monthly|manual|pre_restore
            $table->string('status', 24)->default('completed');
            $table->string('artifact_format', 24)->default('.dump.zst');
            $table->text('object_key_or_snapshot_id')->nullable();
            $table->string('checksum_sha256', 64)->nullable();
            $table->bigInteger('size_bytes')->default(0);
            $table->integer('duration_ms')->default(0);
            $table->smallInteger('attempt')->default(1);
            $table->string('failure_stage', 64)->nullable();
            $table->text('error_message')->nullable();
            $table->jsonb('log_summary')->default('[]');
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('finished_at')->nullable();
            $table->timestampsTz();
        });

        Schema::create('scheduled_tasks', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('project_slug', 120)->nullable();
            $table->uuid('application_id')->nullable();
            $table->string('target_type', 24)->default('container');
            $table->uuid('target_id')->nullable();
            $table->string('target_label', 255);
            $table->string('name', 120);
            $table->string('cron_expression', 64);
            $table->text('command');
            $table->string('execution_mode', 24)->default('docker_exec');
            $table->integer('timeout_seconds')->default(300);
            $table->boolean('without_overlapping')->default(true);
            $table->boolean('is_enabled')->default(true);
            $table->timestampsTz();
        });

        Schema::create('scheduled_task_runs', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('scheduled_task_id')->constrained('scheduled_tasks')->cascadeOnDelete();
            $table->string('trigger', 24)->default('scheduled');
            $table->string('status', 24)->default('healthy');
            $table->integer('exit_code')->default(0);
            $table->integer('duration_ms')->default(0);
            $table->text('log_path')->nullable();
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('finished_at')->nullable();
            $table->timestampsTz();
        });

        Schema::create('notification_channels', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->cascadeOnDelete();
            $table->string('type', 24); // smtp|telegram|discord|slack|webhook
            $table->string('provider_preset', 24)->nullable(); // custom|gmail|resend|mailgun|postmark|brevo
            $table->string('name', 120);
            $table->string('target_summary', 255)->default('');
            $table->text('config_encrypted');
            $table->boolean('is_system_mailer')->default(false);
            $table->boolean('is_enabled')->default(true);
            $table->timestampTz('last_tested_at')->nullable();
            $table->timestampsTz();
        });

        Schema::create('alert_rules', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('event_type', 48);
            $table->string('channels_summary', 255)->default('System SMTP');
            $table->jsonb('threshold_config')->default('{}');
            $table->jsonb('channel_ids')->default('[]');
            $table->integer('cooldown_minutes')->default(15);
            $table->boolean('is_enabled')->default(true);
            $table->timestampsTz();
        });

        Schema::create('security_settings', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->cascadeOnDelete();
            $table->string('dashboard_access_mode', 24)->default('public'); // public|ip_allowlist|mesh_only
            $table->jsonb('allowed_cidrs')->default('[]');
            $table->boolean('include_encryption_key_in_backup')->default(false);
            $table->text('recovery_key_encrypted');
            $table->timestampsTz();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('security_settings');
        Schema::dropIfExists('alert_rules');
        Schema::dropIfExists('notification_channels');
        Schema::dropIfExists('scheduled_task_runs');
        Schema::dropIfExists('scheduled_tasks');
        Schema::dropIfExists('backup_runs');
        Schema::dropIfExists('backup_policy_destinations');
        Schema::dropIfExists('backup_policies');
        Schema::dropIfExists('backup_destinations');
    }
};
