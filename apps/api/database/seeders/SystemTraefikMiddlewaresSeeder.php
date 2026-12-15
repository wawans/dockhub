<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Domains\Ingress\Models\TraefikMiddleware;
use Illuminate\Database\Seeder;

final class SystemTraefikMiddlewaresSeeder extends Seeder
{
    public function run(): void
    {
        $defaults = [
            [
                'name' => 'force-https',
                'type' => 'redirect_https',
                'config' => ['permanent' => 'true'],
            ],
            [
                'name' => 'rate-limit-default',
                'type' => 'rate_limit',
                'config' => ['average' => '100', 'burst' => '200'],
            ],
            [
                'name' => 'security-headers',
                'type' => 'headers_cors',
                'config' => ['hsts' => '31536000', 'nosniff' => 'true'],
            ],
        ];

        foreach ($defaults as $mw) {
            TraefikMiddleware::query()->firstOrCreate(
                ['workspace_id' => null, 'name' => $mw['name']],
                [
                    'type' => $mw['type'],
                    'config' => $mw['config'],
                    'is_system' => true,
                ],
            );
        }
    }
}
