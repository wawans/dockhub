<?php

declare(strict_types=1);

return [
    'api_path' => 'api/v1',
    'api_domain' => null,
    'export_path' => '../../contracts/openapi.yaml',
    'info' => [
        'version' => env('API_VERSION', '1.0.0'),
        'description' => 'Dockhub Control Plane Headless OpenAPI 3.1 REST API.',
    ],
    'ui' => [
        'title' => 'Dockhub API Reference',
        'theme' => 'light',
        'hide_try_it' => false,
        'hide_schemas' => false,
        'layout' => 'responsive',
    ],
    'servers' => null,
    'enum_cases_description_strategy' => 'description',
    'middleware' => [
        'web',
    ],
    'extensions' => [],
];
