<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cluster_domains', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->string('base_domain', 255)->unique();
            $table->boolean('is_wildcard')->default(true);
            $table->string('dns_provider', 32)->default('cloudflare');
            $table->string('dns_zone_id', 128)->nullable();
            $table->string('ssl_status', 24)->default('pending');
            $table->timestampTz('ssl_expires_at')->nullable();
            $table->boolean('is_default')->default(false);
            $table->timestampTz('last_verified_at')->nullable();
            $table->timestampsTz();
        });

        Schema::create('traefik_middlewares', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->cascadeOnDelete();
            $table->string('name', 120);
            $table->string('type', 32);
            $table->jsonb('config')->default('{}');
            $table->boolean('is_system')->default(false);
            $table->timestampsTz();

            $table->unique(['workspace_id', 'name']);
        });

        Schema::create('domains', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->foreignUuid('cluster_domain_id')->nullable()->constrained('cluster_domains')->nullOnDelete();
            $table->string('project_slug', 120)->nullable();
            $table->uuid('environment_id')->nullable();
            $table->uuid('application_id')->nullable();
            $table->string('target_type', 24)->default('application');
            $table->uuid('target_id')->nullable();
            $table->string('target_label', 255)->default('');
            $table->string('hostname', 255)->unique();
            $table->boolean('is_primary')->default(false);
            $table->boolean('redirect_to_primary')->default(false);
            $table->string('routing_mode', 24)->default('edge_1hop');
            $table->boolean('cloudflare_proxied')->default(true);
            $table->string('cloudflare_record_id', 128)->nullable();
            $table->string('dns_status', 24)->default('healthy');
            $table->string('ssl_mode', 24)->default('wildcard');
            $table->string('ssl_status', 24)->default('active');
            $table->timestampTz('ssl_expires_at')->nullable();
            $table->text('custom_cert_encrypted')->nullable();
            $table->text('custom_key_encrypted')->nullable();
            $table->timestampsTz();
        });

        Schema::create('traefik_routes', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('domain_id')->constrained('domains')->cascadeOnDelete();
            $table->string('path_prefix', 255)->default('/');
            $table->integer('target_port')->default(8080);
            $table->integer('priority')->default(100);
            $table->boolean('force_https')->default(true);
            $table->boolean('strip_prefix')->default(false);
            $table->string('healthcheck_path', 255)->nullable();
            $table->boolean('sticky_sessions')->default(false);
            $table->jsonb('middlewares')->default('[]');
            $table->boolean('is_enabled')->default(true);
            $table->timestampsTz();
        });

        Schema::create('traefik_configs', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->nullable()->constrained('workspaces')->cascadeOnDelete();
            $table->string('acme_email', 255)->default('admin@example.com');
            $table->string('dns_provider_preset', 32)->default('cloudflare');
            $table->text('static_yaml');
            $table->text('custom_dynamic_yaml')->default('');
            $table->text('env_vars_encrypted')->nullable();
            $table->boolean('restart_required')->default(false);
            $table->timestampTz('last_restarted_at')->nullable();
            $table->string('updated_by', 120)->default('System');
            $table->timestampsTz();
        });

        Schema::create('resource_links', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('workspace_id')->constrained('workspaces')->cascadeOnDelete();
            $table->foreignUuid('source_application_id')->constrained('applications')->cascadeOnDelete();
            $table->string('target_type', 24);
            $table->uuid('target_id');
            $table->string('target_engine', 32)->default('postgres');
            $table->string('target_node_ip', 64);
            $table->integer('target_port');
            $table->string('env_prefix', 64)->default('DB');
            $table->jsonb('injected_keys')->default('[]');
            $table->timestampsTz();

            $table->unique(['source_application_id', 'target_type', 'target_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('resource_links');
        Schema::dropIfExists('traefik_configs');
        Schema::dropIfExists('traefik_routes');
        Schema::dropIfExists('domains');
        Schema::dropIfExists('traefik_middlewares');
        Schema::dropIfExists('cluster_domains');
    }
};
