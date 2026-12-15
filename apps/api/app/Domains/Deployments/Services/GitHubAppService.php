<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Services;

use App\Domains\Deployments\Models\GitConnection;
use App\Domains\Settings\Services\InstanceSettingsResolver;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Official GitHub App Manifest, Installation, RS256 App JWT, Access Token,
 * live repository discovery, and webhook signature verification service.
 */
final class GitHubAppService
{
    private const string API_BASE = 'https://api.github.com';

    private const string WEB_BASE = 'https://github.com';

    private const string API_VERSION = '2022-11-28';

    private const string USER_AGENT = 'Dockhub-Control-Plane';

    public function __construct(
        private readonly InstanceSettingsResolver $settings,
    ) {}

    /**
     * Builds the official GitHub App Manifest POST payload & action URL.
     *
     * @return array{action_url: string, manifest_json: string, state: string}
     */
    public function buildManifestPayload(GitConnection $connection, string $state): array
    {
        $panelUrl = $this->settings->panelUrl();
        $isHttps = str_starts_with(strtolower($panelUrl), 'https://');

        $appName = $this->buildGithubAppName($connection);
        $manifest = [
            'name' => $appName,
            'url' => $panelUrl,
            'hook_attributes' => [
                'url' => "{$panelUrl}/api/v1/webhooks/github/{$connection->id}",
                'active' => $isHttps,
            ],
            'redirect_url' => "{$panelUrl}/api/v1/git-connections/github/manifest/callback",
            'callback_urls' => [
                "{$panelUrl}/api/v1/git-connections/github/install/callback",
            ],
            'setup_url' => "{$panelUrl}/api/v1/git-connections/github/install/callback",
            'setup_on_update' => true,
            'public' => false,
            'default_permissions' => [
                'contents' => 'read',
                'metadata' => 'read',
                'emails' => 'read',
            ],
            'default_events' => [
                'push',
            ],
        ];

        $encodedManifest = json_encode($manifest, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $org = $this->normalizeGithubHandle($connection->account_or_host);
        $actionUrl = ($connection->is_org && $org !== '')
            ? sprintf('%s/organizations/%s/settings/apps/new?state=%s', self::WEB_BASE, rawurlencode($org), rawurlencode($state))
            : sprintf('%s/settings/apps/new?state=%s', self::WEB_BASE, rawurlencode($state));

        return [
            'action_url' => $actionUrl,
            'manifest_json' => $encodedManifest,
            'state' => $state,
        ];
    }

    /**
     * Exchanges the temporary GitHub App Manifest `code` for real App credentials.
     *
     * @return array{
     *   app_id: string,
     *   slug: string,
     *   name: string,
     *   html_url: string,
     *   owner_login: string,
     *   client_id: string,
     *   client_secret: string,
     *   webhook_secret: string,
     *   private_key_pem: string
     * }
     */
    public function exchangeManifestCode(string $code): array
    {
        $response = Http::withHeaders([
            'Accept' => 'application/vnd.github+json',
            'X-GitHub-Api-Version' => self::API_VERSION,
            'User-Agent' => self::USER_AGENT,
        ])
            ->timeout(20)
            ->send('POST', sprintf('%s/app-manifests/%s/conversions', self::API_BASE, rawurlencode($code)));

        if (! $response->successful()) {
            $bodyMsg = is_string($response->json('message')) ? $response->json('message') : $response->body();
            throw new RuntimeException("GitHub App manifest conversion failed (HTTP {$response->status()}): {$bodyMsg}");
        }

        $data = $response->json();
        if (! is_array($data)) {
            throw new RuntimeException('GitHub returned an invalid manifest conversion payload.');
        }

        $appId = trim((string) ($data['id'] ?? ''));
        $slug = trim((string) ($data['slug'] ?? ''));
        $pem = trim((string) ($data['pem'] ?? ''));
        if ($appId === '' || $slug === '' || $pem === '') {
            throw new RuntimeException('GitHub manifest conversion response is missing app ID, slug, or private key.');
        }

        $owner = is_array($data['owner'] ?? null) ? $data['owner'] : [];

        return [
            'app_id' => $appId,
            'slug' => $slug,
            'name' => trim((string) ($data['name'] ?? $slug)),
            'html_url' => trim((string) ($data['html_url'] ?? (self::WEB_BASE."/apps/{$slug}"))),
            'owner_login' => trim((string) ($owner['login'] ?? '')),
            'client_id' => trim((string) ($data['client_id'] ?? '')),
            'client_secret' => trim((string) ($data['client_secret'] ?? '')),
            'webhook_secret' => trim((string) ($data['webhook_secret'] ?? '')),
            'private_key_pem' => $pem,
        ];
    }

    public function buildInstallUrl(GitConnection $connection, ?string $state = null): ?string
    {
        if (is_string($connection->installation_id) && trim($connection->installation_id) !== '') {
            if ($connection->is_org) {
                $org = $this->normalizeGithubHandle($connection->account_or_host);
                if ($org !== '') {
                    return sprintf('%s/organizations/%s/settings/installations/%s', self::WEB_BASE, rawurlencode($org), rawurlencode($connection->installation_id));
                }
            }

            return sprintf('%s/settings/installations/%s', self::WEB_BASE, rawurlencode($connection->installation_id));
        }

        $slug = is_string($connection->app_slug) ? trim($connection->app_slug) : '';
        if ($slug === '') {
            return null;
        }

        $base = sprintf('%s/apps/%s/installations/new', self::WEB_BASE, rawurlencode($slug));

        return $state !== null && $state !== ''
            ? $base.'?state='.rawurlencode($state)
            : $base;
    }

    /**
     * Signs a short-lived GitHub App JWT using RS256 (`openssl_sign`).
     */
    public function createAppJwt(string $appId, string $privateKeyPem): string
    {
        $now = time();
        $header = $this->base64UrlEncode(json_encode(['alg' => 'RS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $issuer = ctype_digit($appId) ? (int) $appId : $appId;
        $payload = $this->base64UrlEncode(json_encode([
            'iat' => $now - 60,
            'exp' => $now + 540,
            'iss' => $issuer,
        ], JSON_THROW_ON_ERROR));

        $signingInput = "{$header}.{$payload}";
        $privateKey = openssl_pkey_get_private($privateKeyPem);
        if ($privateKey === false) {
            throw new RuntimeException('Stored GitHub App private key could not be loaded by OpenSSL.');
        }

        $signature = '';
        $ok = openssl_sign($signingInput, $signature, $privateKey, OPENSSL_ALGO_SHA256);
        if (! $ok) {
            throw new RuntimeException('Failed to sign GitHub App JWT with RS256.');
        }

        return "{$signingInput}.".$this->base64UrlEncode($signature);
    }

    /**
     * Queries GitHub for this App's installation(s) and returns the verified installation metadata.
     *
     * @return array{installation_id: string, account_login: string, repository_selection: string}|null
     */
    public function syncInstallation(GitConnection $connection, ?string $preferredInstallationId = null): ?array
    {
        [$appId, $pem] = $this->requireAppCredentials($connection);
        $jwt = $this->createAppJwt($appId, $pem);

        if ($preferredInstallationId !== null && trim($preferredInstallationId) !== '') {
            $resp = Http::withHeaders($this->githubHeaders($jwt))
                ->timeout(15)
                ->get(sprintf('%s/app/installations/%s', self::API_BASE, rawurlencode(trim($preferredInstallationId))));

            if ($resp->successful()) {
                $item = $resp->json();
                if (is_array($item) && isset($item['id'])) {
                    return $this->extractInstallationSummary($item);
                }
            }

            if ($resp->status() !== 404) {
                $msg = is_string($resp->json('message')) ? $resp->json('message') : $resp->body();
                throw new RuntimeException("Failed to verify GitHub installation (HTTP {$resp->status()}): {$msg}");
            }
        }

        $resp = Http::withHeaders($this->githubHeaders($jwt))
            ->timeout(15)
            ->get(self::API_BASE.'/app/installations?per_page=20');

        if (! $resp->successful()) {
            $msg = is_string($resp->json('message')) ? $resp->json('message') : $resp->body();
            throw new RuntimeException("Failed to query GitHub App installations (HTTP {$resp->status()}): {$msg}");
        }

        $items = $resp->json();
        if (! is_array($items) || $items === []) {
            return null;
        }

        $expectedHandle = strtolower($this->normalizeGithubHandle($connection->account_or_host));
        $chosen = null;
        foreach ($items as $item) {
            if (! is_array($item) || ! isset($item['id'])) {
                continue;
            }
            $summary = $this->extractInstallationSummary($item);
            if ($expectedHandle !== '' && strtolower($summary['account_login']) === $expectedHandle) {
                return $summary;
            }
            $chosen ??= $summary;
        }

        return $chosen;
    }

    /**
     * Exchanges the App JWT for a 1-hour Installation Access Token (cached encrypted for 50 min).
     */
    public function getInstallationAccessToken(GitConnection $connection, bool $forceRefresh = false): string
    {
        $installationId = is_string($connection->installation_id) ? trim($connection->installation_id) : '';
        if ($installationId === '') {
            throw new RuntimeException('GitHub App installation has not been completed yet.');
        }

        $cacheKey = "dockhub:github:inst_token:{$connection->id}:{$installationId}";
        if (! $forceRefresh) {
            $cached = Cache::get($cacheKey);
            if (is_string($cached) && $cached !== '') {
                try {
                    return Crypt::decryptString($cached);
                } catch (\Throwable) {
                    // Cache entry corrupted or key rotated — mint fresh token below.
                }
            }
        }

        [$appId, $pem] = $this->requireAppCredentials($connection);
        $jwt = $this->createAppJwt($appId, $pem);

        $resp = Http::withHeaders($this->githubHeaders($jwt))
            ->timeout(15)
            ->send('POST', sprintf('%s/app/installations/%s/access_tokens', self::API_BASE, rawurlencode($installationId)));

        if (! $resp->successful()) {
            $msg = is_string($resp->json('message')) ? $resp->json('message') : $resp->body();
            throw new RuntimeException("GitHub access token exchange failed (HTTP {$resp->status()}): {$msg}");
        }

        $token = trim((string) ($resp->json('token') ?? ''));
        if ($token === '') {
            throw new RuntimeException('GitHub did not return an installation access token.');
        }

        Cache::put($cacheKey, Crypt::encryptString($token), now()->addMinutes(50));

        return $token;
    }

    /**
     * Lists real GitHub repositories accessible to this GitHub App installation.
     *
     * @return list<array<string, mixed>>
     */
    public function listInstallationRepositories(GitConnection $connection, bool $forceRefresh = false): array
    {
        $installationId = is_string($connection->installation_id) ? trim($connection->installation_id) : '';
        if ($installationId === '') {
            return [];
        }

        $cacheKey = "dockhub:github:repos:{$connection->id}:{$installationId}";
        if (! $forceRefresh) {
            $cached = Cache::get($cacheKey);
            if (is_array($cached)) {
                /** @var list<array<string, mixed>> $cached */
                return $cached;
            }
        }

        $token = $this->getInstallationAccessToken($connection, $forceRefresh);
        $repos = [];

        for ($page = 1; $page <= 3; $page++) {
            $resp = Http::withHeaders($this->githubHeaders($token))
                ->timeout(20)
                ->get(self::API_BASE.'/installation/repositories', [
                    'per_page' => 100,
                    'page' => $page,
                ]);

            if ($resp->status() === 401 && $page === 1 && ! $forceRefresh) {
                $token = $this->getInstallationAccessToken($connection, true);
                $resp = Http::withHeaders($this->githubHeaders($token))
                    ->timeout(20)
                    ->get(self::API_BASE.'/installation/repositories', [
                        'per_page' => 100,
                        'page' => $page,
                    ]);
            }

            if (! $resp->successful()) {
                $msg = is_string($resp->json('message')) ? $resp->json('message') : $resp->body();
                throw new RuntimeException("Failed to fetch GitHub repositories (HTTP {$resp->status()}): {$msg}");
            }

            $batch = $resp->json('repositories');
            if (! is_array($batch) || $batch === []) {
                break;
            }

            foreach ($batch as $item) {
                if (! is_array($item)) {
                    continue;
                }

                $fullName = trim((string) ($item['full_name'] ?? ''));
                $name = trim((string) ($item['name'] ?? ''));
                if ($fullName === '' || $name === '') {
                    continue;
                }

                $language = is_string($item['language'] ?? null) && trim($item['language']) !== ''
                    ? trim($item['language'])
                    : 'Unknown';
                $updatedIso = (string) ($item['pushed_at'] ?? $item['updated_at'] ?? '');

                $repos[] = [
                    'id' => (string) ($item['id'] ?? $fullName),
                    'connection_id' => $connection->id,
                    'full_name' => $fullName,
                    'name' => $name,
                    'html_url' => (string) ($item['html_url'] ?? (self::WEB_BASE."/{$fullName}")),
                    'clone_url' => (string) ($item['clone_url'] ?? (self::WEB_BASE."/{$fullName}.git")),
                    'is_private' => (bool) ($item['private'] ?? false),
                    'language' => $language,
                    'framework_hint' => $this->inferFrameworkHint($language),
                    'updated_at' => $this->formatUpdatedAt($updatedIso),
                    'default_branch' => trim((string) ($item['default_branch'] ?? 'main')) ?: 'main',
                    'is_monorepo' => false,
                    'detected_dirs' => [],
                ];
            }

            if (count($batch) < 100) {
                break;
            }
        }

        usort($repos, static fn (array $a, array $b): int => strcmp((string) $b['updated_at'], (string) $a['updated_at']));
        Cache::put($cacheKey, $repos, now()->addMinutes(2));

        return $repos;
    }

    public function forgetRepositoryCache(GitConnection $connection): void
    {
        if (is_string($connection->installation_id) && $connection->installation_id !== '') {
            Cache::forget("dockhub:github:repos:{$connection->id}:{$connection->installation_id}");
        }
    }

    public function verifyWebhookSignature(string $rawBody, ?string $signatureHeader, string $webhookSecret): bool
    {
        if (! is_string($signatureHeader) || ! str_starts_with($signatureHeader, 'sha256=') || $webhookSecret === '') {
            return false;
        }

        $expected = 'sha256='.hash_hmac('sha256', $rawBody, $webhookSecret);

        return hash_equals($expected, $signatureHeader);
    }

    public function normalizeGithubHandle(string $raw): string
    {
        $clean = trim($raw);
        $clean = preg_replace('#^https?://(www\.)?github\.com/#i', '', $clean) ?? $clean;
        $clean = preg_replace('#^github\.com/#i', '', $clean) ?? $clean;
        $clean = trim($clean, " \t\n\r\0\x0B/@");

        $parts = explode('/', $clean);

        return trim($parts[0]);
    }

    private function buildGithubAppName(GitConnection $connection): string
    {
        $base = Str::slug($connection->name) ?: 'dockhub';
        $suffix = bin2hex(random_bytes(3));
        $maxBaseLen = 34 - strlen('dockhub--'.$suffix);
        $trimmed = trim(substr($base, 0, max(4, $maxBaseLen)), '-');

        return "dockhub-{$trimmed}-{$suffix}";
    }

    /**
     * @return array{0: string, 1: string}
     */
    private function requireAppCredentials(GitConnection $connection): array
    {
        $creds = $connection->decodedCredentials();
        $appId = trim((string) ($connection->app_id ?? $creds['app_id'] ?? ''));
        $pem = trim((string) ($creds['private_key_pem'] ?? ''));

        if ($appId === '' || $pem === '') {
            throw new RuntimeException('GitHub App credentials are incomplete. Re-register this GitHub App from Settings -> Git.');
        }

        return [$appId, $pem];
    }

    /**
     * @return array<string, string>
     */
    private function githubHeaders(string $bearerToken): array
    {
        return [
            'Authorization' => "Bearer {$bearerToken}",
            'Accept' => 'application/vnd.github+json',
            'X-GitHub-Api-Version' => self::API_VERSION,
            'User-Agent' => self::USER_AGENT,
        ];
    }

    /**
     * @param  array<string, mixed>  $item
     * @return array{installation_id: string, account_login: string, repository_selection: string}
     */
    private function extractInstallationSummary(array $item): array
    {
        $account = is_array($item['account'] ?? null) ? $item['account'] : [];

        return [
            'installation_id' => trim((string) ($item['id'] ?? '')),
            'account_login' => trim((string) ($account['login'] ?? '')),
            'repository_selection' => trim((string) ($item['repository_selection'] ?? 'selected')),
        ];
    }

    private function inferFrameworkHint(string $language): string
    {
        return match (strtolower($language)) {
            'php', 'blade' => 'laravel_preset',
            'dockerfile' => 'dockerfile',
            default => 'railpack',
        };
    }

    private function formatUpdatedAt(string $iso): string
    {
        if (trim($iso) === '') {
            return '';
        }

        try {
            return Carbon::parse($iso)->utc()->toIso8601String();
        } catch (\Throwable) {
            return $iso;
        }
    }

    private function base64UrlEncode(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }
}
