<?php

declare(strict_types=1);

it('returns healthy status from /api/v1/health', function (): void {
    $response = $this->getJson('/api/v1/health');

    $response->assertOk()
        ->assertJsonStructure([
            'status',
            'service',
            'version',
            'protocol_version',
            'timestamp',
        ])
        ->assertJson([
            'status' => 'ok',
            'service' => 'dockhub-api',
            'protocol_version' => 1,
        ]);
});

it('generates OpenAPI 3.1 contract at /docs/api.json', function (): void {
    $response = $this->getJson('/docs/api.json');

    $response->assertOk()
        ->assertJsonPath('paths./health.get.summary', 'Control Plane health check');

    expect((string) $response->json('openapi'))->toStartWith('3.1.');
});

it('does not expose a public /setup route', function (): void {
    $this->get('/setup')->assertNotFound();
    $this->getJson('/api/v1/setup')->assertNotFound();
});
