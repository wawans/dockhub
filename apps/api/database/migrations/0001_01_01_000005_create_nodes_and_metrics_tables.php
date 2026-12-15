<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('nodes', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->nullOnDelete();
            $table->string('name', 120);
            $table->jsonb('roles')->default('["runtime"]');
            $table->smallInteger('max_concurrent_builds')->default(1);
            $table->string('mesh_provider', 32)->default('tailscale');
            $table->ipAddress('private_ip');
            $table->ipAddress('public_ip')->nullable();
            $table->boolean('enable_direct_edge')->default(false);
            $table->string('architecture', 16)->default('amd64');
            $table->boolean('supports_disk_quota')->default(false);
            $table->smallInteger('disk_cleanup_threshold_pct')->default(85);
            $table->string('status', 24)->default('enrolling');
            $table->jsonb('labels')->default('{}');
            $table->jsonb('specs')->default('{}');
            $table->text('agent_token_hash');
            $table->string('client_cert_serial', 128)->nullable();
            $table->smallInteger('agent_protocol_version')->default(1);
            $table->timestampTz('last_heartbeat_at')->nullable();
            $table->timestampsTz();
            $table->softDeletesTz();
        });

        Schema::create('node_enrollment_tokens', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->nullOnDelete();
            $table->text('token_hash')->unique();
            $table->string('mesh_provider', 32)->default('tailscale');
            $table->jsonb('preset_roles')->default('["runtime"]');
            $table->smallInteger('preset_max_concurrent_builds')->default(1);
            $table->integer('max_uses')->nullable()->default(1);
            $table->integer('uses_count')->default(0);
            $table->timestampTz('revoked_at')->nullable();
            $table->timestampTz('expires_at');
            $table->timestampTz('used_at')->nullable();
            $table->foreignUuid('created_by')->constrained('users');
            $table->timestampsTz();
        });

        Schema::create('node_metrics', function (Blueprint $table): void {
            $table->timestampTz('ts');
            $table->foreignUuid('node_id')->constrained('nodes')->cascadeOnDelete();
            $table->float('cpu_pct');
            $table->bigInteger('mem_used_bytes');
            $table->bigInteger('mem_total_bytes');
            $table->bigInteger('disk_used_bytes');
            $table->bigInteger('disk_total_bytes');
            $table->bigInteger('net_rx_bps')->default(0);
            $table->bigInteger('net_tx_bps')->default(0);
            $table->float('load_1m')->default(0);

            $table->primary(['node_id', 'ts']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('node_metrics');
        Schema::dropIfExists('node_enrollment_tokens');
        Schema::dropIfExists('nodes');
    }
};
