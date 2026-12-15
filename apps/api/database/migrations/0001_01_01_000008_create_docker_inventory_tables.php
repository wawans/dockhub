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
        Schema::create('containers', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('node_id')->constrained('nodes')->cascadeOnDelete();
            $table->string('docker_container_id', 64);
            $table->string('name', 255);
            $table->string('managed_type', 32)->nullable();
            $table->uuid('managed_id')->nullable();
            $table->string('managed_owner', 255)->nullable();
            $table->text('image');
            $table->string('state', 24)->default('running');
            $table->string('health_status', 24)->nullable();
            $table->string('restart_policy', 32)->default('unless-stopped');
            $table->foreignUuid('resource_plan_id')->nullable()->constrained('resource_plans')->nullOnDelete();
            $table->integer('bound_tailnet_port')->nullable();
            $table->float('cpu_pct')->default(0);
            $table->integer('mem_mb')->default(0);
            $table->integer('mem_limit_mb')->default(0);
            $table->bigInteger('disk_usage_bytes')->default(0);
            $table->jsonb('ports')->default('[]');
            $table->jsonb('mounts')->default('[]');
            $table->jsonb('networks')->default('[]');
            $table->jsonb('env_preview')->default('{}');
            $table->jsonb('labels')->default('{}');
            $table->timestampTz('started_at')->nullable();
            $table->timestampTz('last_synced_at')->useCurrent();
            $table->timestampsTz();

            $table->unique(['node_id', 'docker_container_id']);
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement(
                "CREATE UNIQUE INDEX containers_node_bound_port_running_unique ON containers (node_id, bound_tailnet_port) WHERE bound_tailnet_port IS NOT NULL AND state = 'running'",
            );
        }

        Schema::create('docker_volumes', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('node_id')->constrained('nodes')->cascadeOnDelete();
            $table->string('name', 255);
            $table->string('driver', 64)->default('local');
            $table->text('mountpoint')->default('');
            $table->bigInteger('size_bytes')->default(0);
            $table->boolean('is_in_use')->default(false);
            $table->jsonb('attached_containers')->default('[]');
            $table->foreignUuid('managed_environment_id')->nullable()->constrained('environments')->nullOnDelete();
            $table->timestampTz('last_synced_at')->useCurrent();
            $table->timestampsTz();

            $table->unique(['node_id', 'name']);
        });

        Schema::create('docker_networks', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('node_id')->constrained('nodes')->cascadeOnDelete();
            $table->string('docker_network_id', 64);
            $table->string('name', 255);
            $table->string('driver', 32)->default('bridge');
            $table->string('subnet', 64)->nullable();
            $table->boolean('internal_only')->default(false);
            $table->boolean('is_managed')->default(false);
            $table->boolean('is_in_use')->default(false);
            $table->jsonb('attached_containers')->default('[]');
            $table->timestampTz('last_synced_at')->useCurrent();
            $table->timestampsTz();

            $table->unique(['node_id', 'docker_network_id']);
        });

        Schema::create('docker_images', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('node_id')->constrained('nodes')->cascadeOnDelete();
            $table->string('docker_image_id', 128);
            $table->string('repository', 255);
            $table->string('tag', 128)->default('latest');
            $table->string('digest', 128)->nullable();
            $table->bigInteger('size_bytes')->default(0);
            $table->string('architecture', 16)->default('amd64');
            $table->boolean('is_in_use')->default(false);
            $table->boolean('is_dangling')->default(false);
            $table->integer('containers_count')->default(0);
            $table->jsonb('used_by_containers')->default('[]');
            $table->string('registry_source', 255)->default('Docker Hub');
            $table->jsonb('exposed_ports')->default('[]');
            $table->integer('layers_count')->default(1);
            $table->timestampTz('created_on_host_at')->nullable();
            $table->timestampTz('last_synced_at')->useCurrent();
            $table->timestampsTz();

            $table->unique(['node_id', 'docker_image_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('docker_images');
        Schema::dropIfExists('docker_networks');
        Schema::dropIfExists('docker_volumes');
        Schema::dropIfExists('containers');
    }
};
