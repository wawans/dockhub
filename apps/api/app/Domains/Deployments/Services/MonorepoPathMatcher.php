<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Services;

/**
 * Evaluates monorepo changed file paths against root_directory and watch_paths globs
 * so Git push webhooks trigger builds only for affected applications.
 */
final class MonorepoPathMatcher
{
    /**
     * @param  list<string>  $changedFiles
     * @param  list<string>  $watchPaths
     */
    public function shouldTrigger(string $rootDirectory, array $watchPaths, array $changedFiles): bool
    {
        if ($changedFiles === []) {
            return true;
        }

        $patterns = [];
        $cleanRoot = trim(str_replace('\\', '/', $rootDirectory), '/');
        if ($cleanRoot !== '') {
            $patterns[] = "{$cleanRoot}/**";
        }
        foreach ($watchPaths as $wp) {
            $trimmed = trim(str_replace('\\', '/', $wp), '/');
            if ($trimmed !== '') {
                $patterns[] = $trimmed;
            }
        }

        if ($patterns === []) {
            return true;
        }

        foreach ($changedFiles as $file) {
            $normalized = ltrim(str_replace('\\', '/', trim($file)), '/');
            foreach ($patterns as $pattern) {
                if ($this->globMatch($pattern, $normalized)) {
                    return true;
                }
            }
        }

        return false;
    }

    private function globMatch(string $pattern, string $path): bool
    {
        $quoted = preg_quote($pattern, '#');
        $regex = str_replace(
            ['\*\*/', '\*\*', '\*', '\?'],
            ['(?:.*/)?', '.*', '[^/]*', '.'],
            $quoted,
        );

        return preg_match("#^{$regex}$#", $path) === 1;
    }
}
