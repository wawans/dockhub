<?php

declare(strict_types=1);

namespace App\Domains\Security\Services;

use App\Domains\Operations\Models\SecuritySetting;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;
use Symfony\Component\HttpFoundation\IpUtils;
use Throwable;

/**
 * Evaluates and caches the Control Plane Dashboard Access Policy (`public` | `ip_allowlist` | `mesh_only`).
 */
final class DashboardAccessPolicyService
{
    public const CACHE_KEY = 'dockhub:security:dashboard_access_policy';

    /** @var list<string> */
    private const LOOPBACK_CIDRS = [
        '127.0.0.0/8',
        '::1/128',
    ];

    /** @var list<string> */
    private const MESH_AND_PRIVATE_CIDRS = [
        '127.0.0.0/8',
        '::1/128',
        '100.64.0.0/10',
        '10.0.0.0/8',
        '172.16.0.0/12',
        '192.168.0.0/16',
        'fc00::/7',
    ];

    /**
     * @return array{mode: string, allowed_cidrs: list<string>}
     */
    public function currentPolicy(): array
    {
        /** @var array{mode: string, allowed_cidrs: list<string>} $cached */
        $cached = Cache::remember(self::CACHE_KEY, 60, static function (): array {
            try {
                if (! Schema::hasTable('security_settings')) {
                    return ['mode' => 'public', 'allowed_cidrs' => []];
                }

                $setting = SecuritySetting::query()->orderBy('updated_at', 'desc')->first();
                if ($setting === null) {
                    return ['mode' => 'public', 'allowed_cidrs' => []];
                }

                $mode = in_array($setting->dashboard_access_mode, ['public', 'ip_allowlist', 'mesh_only'], true)
                    ? $setting->dashboard_access_mode
                    : 'public';

                $cidrs = array_values(array_filter(
                    array_map(static fn (mixed $v): string => trim((string) $v), $setting->allowed_cidrs),
                    static fn (string $v): bool => $v !== '',
                ));

                return [
                    'mode' => $mode,
                    'allowed_cidrs' => $cidrs,
                ];
            } catch (Throwable) {
                return ['mode' => 'public', 'allowed_cidrs' => []];
            }
        });

        return $cached;
    }

    public function invalidateCache(): void
    {
        Cache::forget(self::CACHE_KEY);
    }

    /**
     * @param  list<string>  $allowedCidrs
     */
    public function isIpAllowed(?string $ip, string $mode, array $allowedCidrs): bool
    {
        if ($mode === 'public') {
            return true;
        }

        $candidate = trim((string) $ip);
        if ($candidate === '' || filter_var($candidate, FILTER_VALIDATE_IP) === false) {
            return false;
        }

        if ($mode === 'mesh_only') {
            return IpUtils::checkIp($candidate, self::MESH_AND_PRIVATE_CIDRS);
        }

        if ($mode === 'ip_allowlist') {
            if (IpUtils::checkIp($candidate, self::LOOPBACK_CIDRS)) {
                return true;
            }
            $validCidrs = array_values(array_filter($allowedCidrs, static fn (string $c): bool => self::isValidIpOrCidr($c)));
            if ($validCidrs === []) {
                return false;
            }

            return IpUtils::checkIp($candidate, $validCidrs);
        }

        return false;
    }

    /**
     * Returns CIDR ranges for Traefik `ipAllowList` middleware on `panel.yml`, or empty list for `public`.
     *
     * @return list<string>
     */
    public function effectiveTraefikSourceRange(): array
    {
        $policy = $this->currentPolicy();

        return match ($policy['mode']) {
            'mesh_only' => self::MESH_AND_PRIVATE_CIDRS,
            'ip_allowlist' => array_values(array_unique(array_merge(
                self::LOOPBACK_CIDRS,
                array_values(array_filter($policy['allowed_cidrs'], static fn (string $c): bool => self::isValidIpOrCidr($c))),
            ))),
            default => [],
        };
    }

    public static function isValidIpOrCidr(string $entry): bool
    {
        $trimmed = trim($entry);
        if ($trimmed === '') {
            return false;
        }
        if (! str_contains($trimmed, '/')) {
            return filter_var($trimmed, FILTER_VALIDATE_IP) !== false;
        }

        $parts = explode('/', $trimmed, 2);
        $ip = $parts[0];
        $maskStr = $parts[1];
        if (! ctype_digit($maskStr)) {
            return false;
        }
        $mask = (int) $maskStr;

        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            return $mask >= 0 && $mask <= 32;
        }
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false) {
            return $mask >= 0 && $mask <= 128;
        }

        return false;
    }
}
