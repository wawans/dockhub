<?php

declare(strict_types=1);

namespace App\Domains\System\Actions;

use Carbon\CarbonImmutable;

final class CheckHealthAction
{
    /**
     * @return array{
     *     status: string,
     *     service: string,
     *     version: string,
     *     protocol_version: int,
     *     timestamp: string
     * }
     */
    public function execute(): array
    {
        return [
            'status' => 'ok',
            'service' => 'dockhub-api',
            'version' => (string) config('dockhub.version', config('app.version', '1.0.0-dev')),
            'protocol_version' => 1,
            'timestamp' => CarbonImmutable::now()->toIso8601String(),
        ];
    }
}
