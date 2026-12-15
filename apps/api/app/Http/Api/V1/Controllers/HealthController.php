<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\System\Actions\CheckHealthAction;
use Illuminate\Http\JsonResponse;

final class HealthController
{
    /**
     * Control Plane health check.
     *
     * Returns service status, API version, and agent protocol version.
     */
    public function __invoke(CheckHealthAction $action): JsonResponse
    {
        return response()->json($action->execute());
    }
}
