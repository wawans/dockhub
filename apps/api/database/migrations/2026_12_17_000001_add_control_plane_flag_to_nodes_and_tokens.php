<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('nodes', function (Blueprint $table): void {
            $table->boolean('is_control_plane')->default(false)->after('enable_direct_edge');
        });

        Schema::table('node_enrollment_tokens', function (Blueprint $table): void {
            $table->boolean('preset_is_control_plane')->default(false)->after('preset_max_concurrent_builds');
        });
    }

    public function down(): void
    {
        Schema::table('node_enrollment_tokens', function (Blueprint $table): void {
            $table->dropColumn('preset_is_control_plane');
        });

        Schema::table('nodes', function (Blueprint $table): void {
            $table->dropColumn('is_control_plane');
        });
    }
};
