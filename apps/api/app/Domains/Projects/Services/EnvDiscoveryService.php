<?php

declare(strict_types=1);

namespace App\Domains\Projects\Services;

use App\Domains\Deployments\Services\GitHubAppService;
use App\Domains\Docker\Models\Container;
use App\Domains\Projects\Models\Application;
use App\Domains\Projects\Models\EnvVariable;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Discovers expected environment variables from an application's Compose YAML,
 * Git repository (.env.example, docker-compose.yml, Dockerfile), or running containers.
 */
final class EnvDiscoveryService
{
    public function __construct(
        private readonly GitHubAppService $github,
    ) {}

    /**
     * @return array{
     *   data: list<array{key: string, default_value: string|null, required: bool, source: string, configured: bool}>,
     *   sources: list<string>,
     *   note: string|null
     * }
     */
    public function discover(Application $application): array
    {
        $configuredKeys = EnvVariable::query()
            ->where('scope_type', 'application')
            ->where('scope_id', $application->id)
            ->pluck('key')
            ->map(static fn (mixed $k): string => strtoupper(trim((string) $k)))
            ->flip()
            ->all();

        /** @var array<string, array{key: string, default_value: string|null, required: bool, source: string}> $found */
        $found = [];
        /** @var list<string> $scanned */
        $scanned = [];

        $addVar = static function (string $rawKey, ?string $defaultVal, bool $required, string $source) use (&$found): void {
            $key = trim($rawKey);
            if ($key === '' || preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $key) !== 1) {
                return;
            }
            if (isset($found[$key])) {
                if ($found[$key]['default_value'] === null && $defaultVal !== null) {
                    $found[$key]['default_value'] = $defaultVal;
                }
                if ($required) {
                    $found[$key]['required'] = true;
                }

                return;
            }
            $found[$key] = [
                'key' => $key,
                'default_value' => $defaultVal,
                'required' => $required,
                'source' => $source,
            ];
        };

        // 1. Inline Compose YAML
        if (is_string($application->compose_yaml) && trim($application->compose_yaml) !== '') {
            $scanned[] = 'docker-compose.yml (inline)';
            $this->extractFromComposeYaml($application->compose_yaml, 'docker-compose.yml', $addVar);
        }

        // 2. Git Repository files (.env.example, compose file, Dockerfile)
        if ($application->source_type === 'git' && is_string($application->git_repo) && trim($application->git_repo) !== '') {
            $this->discoverFromGitHubRepo($application, $scanned, $addVar);
        }

        // 3. Running / synced containers env_preview keys
        $containers = Container::query()
            ->where('managed_type', 'application')
            ->where('managed_id', $application->id)
            ->orderByDesc('last_synced_at')
            ->limit(5)
            ->get();

        foreach ($containers as $ctr) {
            if ($ctr->env_preview === []) {
                continue;
            }
            $scanned[] = "container:{$ctr->name}";
            foreach ($ctr->env_preview as $k => $v) {
                $addVar((string) $k, (string) $v !== '' && (string) $v !== '***REDACTED***' ? (string) $v : null, false, "container ({$ctr->name})");
            }
        }

        ksort($found);
        $variables = [];
        foreach ($found as $item) {
            $variables[] = [
                'key' => $item['key'],
                'default_value' => $item['default_value'],
                'required' => $item['required'],
                'source' => $item['source'],
                'configured' => isset($configuredKeys[strtoupper($item['key'])]),
            ];
        }

        return [
            'data' => $variables,
            'sources' => array_values(array_unique($scanned)),
            'note' => null,
        ];
    }

    /**
     * @param  callable(string, ?string, bool, string): void  $addVar
     */
    public function extractFromComposeYaml(string $yaml, string $sourceLabel, callable $addVar): void
    {
        // A. Parse ${VAR}, ${VAR:-default}, ${VAR-default}, ${VAR:?err}, ${VAR?err}
        if (preg_match_all('/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:-|:\?|-|\?)([^}]*))?\}/', $yaml, $matches, PREG_SET_ORDER) > 0) {
            foreach ($matches as $m) {
                $key = $m[1];
                $op = $m[2] ?? '';
                $rhs = $m[3] ?? '';
                $isRequired = $op === ':?' || $op === '?' || $op === '';
                $defaultVal = ($op === ':-' || $op === '-') ? trim($rhs) : null;
                $addVar($key, $defaultVal, $isRequired, $sourceLabel);
            }
        }

        // B. Parse `environment:` blocks inside services (list `- KEY=val` / `- KEY` and map `KEY: val`)
        $lines = preg_split('/\r?\n/', $yaml) ?: [];
        $inEnv = false;
        $envIndent = -1;
        foreach ($lines as $rawLine) {
            $trimmed = trim($rawLine);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            $indent = strlen($rawLine) - strlen(ltrim($rawLine, ' '));
            if ($inEnv && $indent <= $envIndent) {
                $inEnv = false;
                $envIndent = -1;
            }
            if (! $inEnv) {
                if ($trimmed === 'environment:') {
                    $inEnv = true;
                    $envIndent = $indent;
                }

                continue;
            }

            if (str_starts_with($trimmed, '-')) {
                $entry = trim(substr($trimmed, 1));
                $entry = trim($entry, "\"'");
                if (str_contains($entry, '=')) {
                    [$k, $v] = explode('=', $entry, 2);
                    $val = trim($v);
                    $isInterpolation = str_contains($val, '${');
                    $addVar(trim($k), $isInterpolation ? null : ($val !== '' ? $val : null), $isInterpolation || $val === '', $sourceLabel);
                } else {
                    $addVar($entry, null, true, $sourceLabel);
                }
            } elseif (str_contains($trimmed, ':')) {
                [$k, $v] = explode(':', $trimmed, 2);
                $val = trim(trim($v), "\"'");
                $isInterpolation = str_contains($val, '${');
                $addVar(trim($k), $isInterpolation ? null : ($val !== '' ? $val : null), $isInterpolation || $val === '', $sourceLabel);
            }
        }
    }

    /**
     * @param  callable(string, ?string, bool, string): void  $addVar
     */
    public function extractFromDotEnv(string $content, string $sourceLabel, callable $addVar): void
    {
        $lines = preg_split('/\r?\n/', $content) ?: [];
        foreach ($lines as $rawLine) {
            $trimmed = trim($rawLine);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            if (str_starts_with($trimmed, 'export ')) {
                $trimmed = trim(substr($trimmed, 7));
            }
            if (! str_contains($trimmed, '=')) {
                continue;
            }
            [$k, $v] = explode('=', $trimmed, 2);
            $val = trim(trim($v), "\"'");
            $addVar(trim($k), $val !== '' ? $val : null, $val === '', $sourceLabel);
        }
    }

    /**
     * @param  callable(string, ?string, bool, string): void  $addVar
     */
    public function extractFromDockerfile(string $content, string $sourceLabel, callable $addVar): void
    {
        $lines = preg_split('/\r?\n/', $content) ?: [];
        foreach ($lines as $rawLine) {
            $trimmed = trim($rawLine);
            if (preg_match('/^(?:ARG|ENV)\s+([A-Za-z_][A-Za-z0-9_]*)(?:[=\s]+(.*))?$/i', $trimmed, $m) === 1) {
                $key = $m[1];
                $val = isset($m[2]) ? trim(trim($m[2]), "\"'") : '';
                $addVar($key, $val !== '' ? $val : null, $val === '', $sourceLabel);
            }
        }
    }

    /**
     * @param  list<string>  $scanned
     * @param  callable(string, ?string, bool, string): void  $addVar
     */
    private function discoverFromGitHubRepo(Application $application, array &$scanned, callable $addVar): void
    {
        $slug = $this->parseGitHubSlug((string) $application->git_repo);
        if ($slug === null) {
            return;
        }

        $token = null;
        $connection = $application->gitConnection;
        if ($connection !== null && $connection->provider === 'github_app' && is_string($connection->installation_id) && $connection->installation_id !== '') {
            try {
                $token = $this->github->getInstallationAccessToken($connection);
            } catch (Throwable) {
                $token = null;
            }
        }

        $branch = trim((string) ($application->git_branch ?? 'main')) ?: 'main';
        $rootPrefix = $application->is_monorepo ? trim((string) $application->root_directory, '/ ') : '';
        $buildCfg = $application->build_config;

        $composeFile = trim((string) ($buildCfg['compose_file_path'] ?? '')) ?: 'docker-compose.yml';
        $dockerfile = trim((string) ($buildCfg['dockerfile_path'] ?? '')) ?: 'Dockerfile';

        $candidateFiles = array_values(array_unique([
            '.env.example',
            '.env.sample',
            '.env.template',
            $composeFile,
            'compose.yml',
            'compose.yaml',
            $dockerfile,
        ]));

        foreach ($candidateFiles as $relPath) {
            $cleanRel = ltrim($relPath, '/');
            $fullPath = $rootPrefix !== '' ? "{$rootPrefix}/{$cleanRel}" : $cleanRel;
            $content = $this->fetchGitHubFile($slug, $fullPath, $branch, $token);
            if ($content === null) {
                continue;
            }

            $scanned[] = $fullPath;
            $lower = strtolower(basename($fullPath));
            if (str_starts_with($lower, '.env')) {
                $this->extractFromDotEnv($content, $fullPath, $addVar);
            } elseif (str_ends_with($lower, '.yml') || str_ends_with($lower, '.yaml')) {
                $this->extractFromComposeYaml($content, $fullPath, $addVar);
            } elseif (str_contains($lower, 'dockerfile')) {
                $this->extractFromDockerfile($content, $fullPath, $addVar);
            }
        }
    }

    private function parseGitHubSlug(string $repo): ?string
    {
        $trimmed = trim($repo);
        if (preg_match('#^([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?$#', $trimmed, $m) === 1) {
            return $m[1];
        }
        if (preg_match('#^https?://(?:www\.)?github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?/?$#i', $trimmed, $m) === 1) {
            return $m[1];
        }
        if (preg_match('#^git@github\.com:([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?$#i', $trimmed, $m) === 1) {
            return $m[1];
        }

        return null;
    }

    private function fetchGitHubFile(string $slug, string $path, string $ref, ?string $token): ?string
    {
        try {
            $url = "https://api.github.com/repos/{$slug}/contents/".implode('/', array_map('rawurlencode', explode('/', $path)));
            $req = Http::timeout(5)
                ->withHeaders([
                    'Accept' => 'application/vnd.github.raw+json',
                    'User-Agent' => 'Dockhub-ControlPlane',
                    'X-GitHub-Api-Version' => '2022-11-28',
                ]);
            if ($token !== null && $token !== '') {
                $req = $req->withToken($token);
            }
            $resp = $req->get($url, ['ref' => $ref]);
            if (! $resp->successful()) {
                return null;
            }
            $body = $resp->body();
            if (strlen($body) > 256 * 1024) {
                return null;
            }

            return $body;
        } catch (Throwable) {
            return null;
        }
    }
}
