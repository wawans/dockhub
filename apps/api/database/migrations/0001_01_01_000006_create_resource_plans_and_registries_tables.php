<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('resource_plans', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('slug', 120);
            $table->integer('cpu_millicores')->nullable();
            $table->integer('memory_mb')->nullable();
            $table->integer('memory_swap_mb')->nullable();
            $table->integer('pids_limit')->nullable();
            $table->integer('disk_limit_mb')->nullable();
            $table->integer('log_max_size_mb')->default(20);
            $table->smallInteger('log_max_files')->default(3);
            $table->boolean('is_default')->default(false);
            $table->boolean('is_system')->default(false);
            $table->timestampsTz();
        });

        Schema::create('container_registries', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('name', 120);
            $table->text('registry_url');
            $table->string('username', 255)->nullable();
            $table->text('password_encrypted')->nullable();
            $table->text('description')->nullable();
            $table->boolean('is_managed_zot')->default(false);
            $table->foreignUuid('managed_node_id')->nullable()->constrained('nodes')->nullOnDelete();
            $table->boolean('is_default_cluster_registry')->default(false);
            $table->timestampsTz();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('container_registries');
        Schema::dropIfExists('resource_plans');
    }
};
