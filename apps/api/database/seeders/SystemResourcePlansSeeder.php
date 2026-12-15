<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Domains\Docker\Models\ResourcePlan;
use Illuminate\Database\Seeder;

class SystemResourcePlansSeeder extends Seeder
{
    public function run(): void
    {
        $plans = [
            [
                'slug' => 'unlimited',
                'name' => 'Unlimited',
                'cpu_millicores' => null,
                'memory_mb' => null,
                'memory_swap_mb' => null,
                'pids_limit' => null,
                'disk_limit_mb' => null,
                'log_max_size_mb' => 20,
                'log_max_files' => 3,
                'is_default' => false,
                'is_system' => true,
            ],
            [
                'slug' => 'micro',
                'name' => 'Micro (0.25 vCPU / 256 MB)',
                'cpu_millicores' => 250,
                'memory_mb' => 256,
                'memory_swap_mb' => 512,
                'pids_limit' => 128,
                'disk_limit_mb' => 2048,
                'log_max_size_mb' => 20,
                'log_max_files' => 3,
                'is_default' => false,
                'is_system' => false,
            ],
            [
                'slug' => 'small',
                'name' => 'Small (0.5 vCPU / 512 MB)',
                'cpu_millicores' => 500,
                'memory_mb' => 512,
                'memory_swap_mb' => 1024,
                'pids_limit' => 256,
                'disk_limit_mb' => 5120,
                'log_max_size_mb' => 20,
                'log_max_files' => 3,
                'is_default' => false,
                'is_system' => false,
            ],
            [
                'slug' => 'medium',
                'name' => 'Medium (1.0 vCPU / 1 GB)',
                'cpu_millicores' => 1000,
                'memory_mb' => 1024,
                'memory_swap_mb' => 2048,
                'pids_limit' => 512,
                'disk_limit_mb' => 10240,
                'log_max_size_mb' => 20,
                'log_max_files' => 3,
                'is_default' => true,
                'is_system' => false,
            ],
            [
                'slug' => 'large',
                'name' => 'Large (2.0 vCPU / 4 GB)',
                'cpu_millicores' => 2000,
                'memory_mb' => 4096,
                'memory_swap_mb' => 8192,
                'pids_limit' => 1024,
                'disk_limit_mb' => 25600,
                'log_max_size_mb' => 20,
                'log_max_files' => 3,
                'is_default' => false,
                'is_system' => false,
            ],
        ];

        foreach ($plans as $plan) {
            ResourcePlan::query()->updateOrCreate(
                ['workspace_id' => null, 'slug' => $plan['slug']],
                $plan,
            );
        }
    }
}
