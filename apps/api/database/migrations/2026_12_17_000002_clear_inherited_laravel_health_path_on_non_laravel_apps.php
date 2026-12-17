<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Before M6B-15 every app's Advanced tab defaulted the health check path to the
 * Laravel-only "/up" and saving that tab persisted it. Rollout readiness is now
 * enforced (2xx/3xx only), so non-Laravel apps that merely inherited "/up" would
 * fail every deploy with HTTP 404. Clear the inherited value so those apps fall
 * back to the TCP port readiness check. Laravel preset apps are left untouched.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('applications')
            ->where('build_type', '!=', 'laravel_preset')
            ->select(['id', 'advanced_config'])
            ->orderBy('id')
            ->chunk(200, function ($rows): void {
                foreach ($rows as $row) {
                    $config = is_string($row->advanced_config)
                        ? json_decode($row->advanced_config, true)
                        : (array) $row->advanced_config;
                    if (! is_array($config)) {
                        continue;
                    }

                    $changed = false;
                    foreach (['healthCheckPath', 'health_check_path'] as $key) {
                        if (is_string($config[$key] ?? null) && trim($config[$key]) === '/up') {
                            $config[$key] = '';
                            $changed = true;
                        }
                    }

                    if ($changed) {
                        DB::table('applications')
                            ->where('id', $row->id)
                            ->update(['advanced_config' => json_encode($config, JSON_THROW_ON_ERROR)]);
                    }
                }
            });
    }

    public function down(): void
    {
        // Irreversible data cleanup: an empty path is a valid user choice afterwards.
    }
};
