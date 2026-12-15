<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('container_registries', function (Blueprint $table): void {
            $table->string('status', 32)->default('verified')->after('is_default_cluster_registry');
            $table->string('container_id', 128)->nullable()->after('status');
            $table->string('container_name', 120)->nullable()->after('container_id');
            $table->string('volume_name', 120)->nullable()->after('container_name');
            $table->jsonb('deploy_logs')->nullable()->after('volume_name');
            $table->text('last_error')->nullable()->after('deploy_logs');
        });
    }

    public function down(): void
    {
        Schema::table('container_registries', function (Blueprint $table): void {
            $table->dropColumn([
                'status',
                'container_id',
                'container_name',
                'volume_name',
                'deploy_logs',
                'last_error',
            ]);
        });
    }
};
