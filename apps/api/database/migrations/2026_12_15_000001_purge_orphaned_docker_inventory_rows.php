<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        $activeNodeIds = DB::table('nodes')->whereNull('deleted_at')->select('id');

        foreach (['containers', 'docker_volumes', 'docker_networks', 'docker_images'] as $table) {
            DB::table($table)
                ->whereNotIn('node_id', $activeNodeIds)
                ->delete();
        }
    }

    public function down(): void
    {
        // One-way data-hygiene purge of orphaned Docker inventory rows from soft-deleted nodes.
    }
};
