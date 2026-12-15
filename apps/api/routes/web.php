<?php

declare(strict_types=1);

use App\Http\Api\V1\Controllers\InternalAgentController;
use Illuminate\Support\Facades\Route;

// Dockhub Control Plane is strictly a headless OpenAPI 3.1 REST API.
// No Blade views or public /setup routes are registered here.
Route::get('/install-agent.sh', [InternalAgentController::class, 'installAgentScript'])
    ->name('public.install-agent');

Route::get('/downloads/{filename}', [InternalAgentController::class, 'downloadAgentArtifact'])
    ->where('filename', '[A-Za-z0-9._-]+')
    ->name('public.downloads.agent');
