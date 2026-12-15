<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('instance_settings', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('instance_name', 120)->default('Dockhub');
            $table->string('panel_url', 255)->nullable();
            $table->string('hub_mesh_addr', 255)->nullable();
            $table->string('default_mesh_provider', 32)->default('tailscale');
            $table->string('timezone', 64)->default('UTC');
            $table->boolean('sync_traefik_panel_config')->default(true);
            $table->timestampsTz();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('instance_settings');
    }
};
