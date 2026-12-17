<?php

declare(strict_types=1);

use App\Domains\Auth\Actions\InitAdminAction;
use App\Domains\Deployments\Jobs\ExecuteDeploymentJob;
use App\Domains\Docker\Models\ContainerRegistry;
use App\Domains\Nodes\Models\Node;
use App\Domains\Nodes\Services\InternalCertificateAuthority;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

/**
 * Creates a throwaway ECDSA P-256 internal CA (mirrors install-manager.sh) and points config at it.
 *
 * @return array{cert: string, key: string, dir: string}
 */
function makeTestInternalCa(): array
{
    $dir = sys_get_temp_dir().'/dockhub-test-ca-'.bin2hex(random_bytes(4));
    mkdir($dir, 0700, true);

    $cnf = $dir.'/openssl.cnf';
    file_put_contents($cnf, "[req]\ndefault_bits=2048\ndistinguished_name=dn\n[dn]\n[v3_ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n");
    $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
    expect($key)->not->toBeFalse();
    $csr = openssl_csr_new(['CN' => 'Dockhub Internal CA'], $key, ['config' => $cnf, 'digest_alg' => 'sha256']);
    $x509 = openssl_csr_sign($csr, null, $key, 3650, ['config' => $cnf, 'digest_alg' => 'sha256', 'x509_extensions' => 'v3_ca'], 1);
    openssl_x509_export($x509, $certPem);
    openssl_pkey_export($key, $keyPem);
    file_put_contents($dir.'/ca.crt', $certPem);
    file_put_contents($dir.'/ca.key', $keyPem);
    chmod($dir.'/ca.key', 0600);

    config([
        'dockhub.ca_cert_path' => $dir.'/ca.crt',
        'dockhub.ca_key_path' => $dir.'/ca.key',
    ]);

    return ['cert' => $certPem, 'key' => $keyPem, 'dir' => $dir];
}

it('issues registry server certificates from the internal CA with IP SANs and serverAuth', function (): void {
    $ca = makeTestInternalCa();
    $service = app(InternalCertificateAuthority::class);
    expect($service->isAvailable())->toBeTrue();

    $issued = $service->issueServerCertificate('dockhub-registry-test', ['100.98.224.2']);

    $parsed = openssl_x509_parse($issued['cert_pem']);
    expect($parsed)->toBeArray();
    expect($parsed['extensions']['subjectAltName'] ?? '')->toContain('IP Address:100.98.224.2');
    expect($parsed['extensions']['extendedKeyUsage'] ?? '')->toContain('TLS Web Server Authentication');
    expect($parsed['extensions']['basicConstraints'] ?? '')->toContain('CA:FALSE');
    expect($parsed['issuer']['CN'] ?? '')->toBe('Dockhub Internal CA');
    expect(openssl_x509_verify($issued['cert_pem'], openssl_pkey_get_public($ca['cert'])))->toBe(1);
    expect(openssl_x509_check_private_key($issued['cert_pem'], $issued['key_pem']))->toBeTrue();
    expect($issued['ca_cert_pem'])->toContain('BEGIN CERTIFICATE');

    expect(fn () => $service->issueServerCertificate('x', ['not-an-ip']))->toThrow(RuntimeException::class);
    expect(fn () => $service->issueServerCertificate('x', []))->toThrow(RuntimeException::class);
});

it('reports the internal CA as unavailable when paths are not configured', function (): void {
    config(['dockhub.ca_cert_path' => '', 'dockhub.ca_key_path' => '']);
    $service = app(InternalCertificateAuthority::class);
    expect($service->isAvailable())->toBeFalse();
    expect(fn () => $service->issueServerCertificate('x', ['100.64.0.1']))->toThrow(RuntimeException::class);
});

it('deploys Managed Zot over HTTPS with an internal-CA certificate and sends the CA with registry credentials', function (): void {
    makeTestInternalCa();
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-tls@example.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = (string) $admin->workspaces()->firstOrFail()->id;

    $node = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'Builder TLS',
        'private_ip' => '100.64.0.20',
        'roles' => ['runtime', 'builder'],
        'max_concurrent_builds' => 2,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-zot-tls'),
    ]);

    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    Http::fake([
        "*/internal/nodes/{$node->id}/command" => Http::response([
            'ok' => true,
            'meta' => [
                'container_id' => 'zot-cid-tls',
                'container_name' => 'dockhub-zot-tls1',
                'volume_name' => 'dockhub-zot-tls1-data',
                'registry_url' => 'https://100.64.0.20:5000',
            ],
        ], 200),
    ]);

    $created = $this->withToken($pat)
        ->postJson('/api/v1/registries', [
            'name' => 'Cluster Zot TLS',
            'is_managed_zot' => true,
            'node_name' => 'Builder TLS',
        ])
        ->assertCreated()
        ->assertJsonPath('status', 'online')
        ->assertJsonPath('url', 'https://100.64.0.20:5000');

    Http::assertSent(function (Request $req): bool {
        $data = $req->data();
        if (($data['type'] ?? null) !== 'registry_deploy') {
            return false;
        }
        $p = $data['payload'];
        $cert = openssl_x509_parse((string) ($p['tls_cert_pem'] ?? ''));

        return is_array($cert)
            && str_contains((string) ($cert['extensions']['subjectAltName'] ?? ''), 'IP Address:100.64.0.20')
            && openssl_x509_check_private_key((string) $p['tls_cert_pem'], (string) ($p['tls_key_pem'] ?? ''))
            && str_contains((string) ($p['ca_cert_pem'] ?? ''), 'BEGIN CERTIFICATE');
    });

    $registry = ContainerRegistry::query()->findOrFail((string) $created->json('id'));
    expect(collect($registry->deploy_logs)->implode("\n"))->toContain('[tls] Issued an HTTPS certificate for 100.64.0.20');
    // The TLS private key is never persisted in deploy logs.
    expect(collect($registry->deploy_logs)->implode("\n"))->not->toContain('PRIVATE KEY');
});

it('falls back to plain HTTP with a visible warning when no internal CA is configured', function (): void {
    config(['dockhub.ca_cert_path' => '', 'dockhub.ca_key_path' => '']);
    $admin = app(InitAdminAction::class)->execute('Admin', 'admin-notls@example.test', 'AdminPass123!');
    $pat = $admin->createToken('admin')->plainTextToken;
    $workspaceId = (string) $admin->workspaces()->firstOrFail()->id;
    $node = Node::query()->create([
        'workspace_id' => $workspaceId,
        'name' => 'Builder Plain',
        'private_ip' => '100.64.0.21',
        'roles' => ['builder'],
        'max_concurrent_builds' => 1,
        'architecture' => 'amd64',
        'status' => 'online',
        'agent_token_hash' => hash('sha256', 'tok-zot-plain'),
    ]);
    config()->set('dockhub.hub_internal_url', 'http://hub.internal:9444');
    Http::fake(["*/internal/nodes/{$node->id}/command" => Http::response(['ok' => true, 'meta' => []], 200)]);

    $created = $this->withToken($pat)
        ->postJson('/api/v1/registries', ['name' => 'Plain Zot', 'is_managed_zot' => true, 'node_name' => 'Builder Plain'])
        ->assertCreated()
        ->assertJsonPath('url', 'http://100.64.0.21:5000');

    Http::assertSent(fn (Request $req): bool => ($req->data()['type'] ?? null) === 'registry_deploy'
        && ($req->data()['payload']['tls_cert_pem'] ?? null) === ''
        && ($req->data()['payload']['tls_key_pem'] ?? null) === '');

    $registry = ContainerRegistry::query()->findOrFail((string) $created->json('id'));
    expect(collect($registry->deploy_logs)->implode("\n"))->toContain('[warn] Dockhub internal CA is not configured');
});

it('includes the internal CA in registry credentials only for managed HTTPS registries', function (): void {
    makeTestInternalCa();
    $job = new ExecuteDeploymentJob('unused');
    $method = new ReflectionMethod($job, 'buildRegistryAuthPayload');

    $managedHttps = new ContainerRegistry([
        'registry_url' => 'https://100.64.0.20:5000',
        'username' => 'dockhub-internal',
        'password_encrypted' => 'zot-secret',
        'is_managed_zot' => true,
    ]);
    $secrets = [];
    $payload = $method->invokeArgs($job, [$managedHttps, &$secrets]);
    expect($payload['ca_cert_pem'])->toContain('BEGIN CERTIFICATE');
    expect($secrets)->toContain('zot-secret');

    $managedHttp = new ContainerRegistry([
        'registry_url' => 'http://100.64.0.20:5000',
        'username' => 'dockhub-internal',
        'password_encrypted' => 'zot-secret',
        'is_managed_zot' => true,
    ]);
    $secrets = [];
    expect($method->invokeArgs($job, [$managedHttp, &$secrets])['ca_cert_pem'])->toBe('');

    $external = new ContainerRegistry([
        'registry_url' => 'https://ghcr.io',
        'username' => 'bot',
        'password_encrypted' => 'ghp_x',
        'is_managed_zot' => false,
    ]);
    $secrets = [];
    expect($method->invokeArgs($job, [$external, &$secrets])['ca_cert_pem'])->toBe('');
});
