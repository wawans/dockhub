<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::table('deployments')
            ->where('is_active', false)
            ->where('status', 'running')
            ->update(['status' => 'superseded']);
    }

    public function down(): void
    {
        DB::table('deployments')
            ->where('is_active', false)
            ->where('status', 'superseded')
            ->update(['status' => 'running']);
    }
};
