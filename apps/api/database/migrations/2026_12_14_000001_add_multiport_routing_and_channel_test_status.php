<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('traefik_routes', function (Blueprint $table): void {
            $table->string('target_service', 120)->nullable()->after('path_prefix');
            $table->unsignedInteger('target_port')->nullable()->change();
        });

        Schema::table('notification_channels', function (Blueprint $table): void {
            $table->string('last_test_status', 24)->nullable()->after('last_tested_at');
        });
    }

    public function down(): void
    {
        Schema::table('traefik_routes', function (Blueprint $table): void {
            $table->dropColumn('target_service');
            $table->unsignedInteger('target_port')->default(8080)->change();
        });

        Schema::table('notification_channels', function (Blueprint $table): void {
            $table->dropColumn('last_test_status');
        });
    }
};
