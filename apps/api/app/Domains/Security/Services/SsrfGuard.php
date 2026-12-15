<?php

declare(strict_types=1);

namespace App\Domains\Security\Services;

use InvalidArgumentException;

/**
 * Self-hosted-aware DNS-resolving SSRF guard.
 * Blocks cloud metadata, loopback, link-local, and Control Plane internal services
 * while permitting public IPs and private mesh/LAN addresses (Tailscale, WireGuard, RFC1918).
 */
final class SsrfGuard
{
    /** @var list<string> */
    private const BLOCKED_HOSTNAMES = [
        'localhost',
        'metadata.google.internal',
        'metadata',
        'postgres',
        'redis',
        'valkey',
        'mailpit',
        'traefik',
        'dockhub-api',
        'dockhub-hub',
        'dockhub-horizon',
        'dockhub-reverb',
        'dockhub-web',
    ];

    /**
     * @param  list<string>  $internalCidrs
     */
    public function __construct(
        private readonly array $internalCidrs = [],
    ) {}

    /**
     * Validate an outbound URL before issuing any HTTP request.
     *
     * @throws InvalidArgumentException
     */
    public function assertAllowedUrl(string $url): void
    {
        $parts = parse_url(trim($url));
        if (! is_array($parts)) {
            throw new InvalidArgumentException('URL is malformed.');
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if (! in_array($scheme, ['http', 'https'], true)) {
            throw new InvalidArgumentException('Only http and https URLs are permitted.');
        }

        $host = strtolower(trim((string) ($parts['host'] ?? ''), '[]'));
        if ($host === '') {
            throw new InvalidArgumentException('URL must include a valid host.');
        }

        if (in_array($host, self::BLOCKED_HOSTNAMES, true) || str_ends_with($host, '.localhost')) {
            throw new InvalidArgumentException("Host \"{$host}\" is blocked by SSRF policy.");
        }

        if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
            $this->assertAllowedIp($host);

            return;
        }

        $ips = $this->resolveHostIps($host);
        if ($ips === []) {
            throw new InvalidArgumentException("Could not resolve host \"{$host}\".");
        }

        foreach ($ips as $ip) {
            $this->assertAllowedIp($ip);
        }
    }

    /**
     * Validate a single IPv4 or IPv6 address against SSRF rules.
     *
     * @throws InvalidArgumentException
     */
    public function assertAllowedIp(string $ip): void
    {
        $packed = @inet_pton($ip);
        if ($packed === false) {
            throw new InvalidArgumentException("Invalid IP address \"{$ip}\".");
        }

        $blockedCidrs = array_merge([
            '0.0.0.0/8',
            '127.0.0.0/8',
            '169.254.0.0/16',
            '::/128',
            '::1/128',
            'fe80::/10',
            'fd00:ec2::254/128',
        ], $this->internalCidrs);

        foreach ($blockedCidrs as $cidr) {
            if ($this->ipInCidr($ip, $cidr)) {
                throw new InvalidArgumentException("Target IP \"{$ip}\" is blocked by SSRF policy.");
            }
        }
    }

    /**
     * @return list<string>
     */
    private function resolveHostIps(string $host): array
    {
        $ips = [];
        $records = @dns_get_record($host, DNS_A | DNS_AAAA);
        if (is_array($records)) {
            foreach ($records as $record) {
                if (isset($record['ip']) && is_string($record['ip'])) {
                    $ips[] = $record['ip'];
                }
                if (isset($record['ipv6']) && is_string($record['ipv6'])) {
                    $ips[] = $record['ipv6'];
                }
            }
        }

        if ($ips === []) {
            $fallback = @gethostbynamel($host);
            if (is_array($fallback)) {
                foreach ($fallback as $ip) {
                    $ips[] = $ip;
                }
            }
        }

        return array_values(array_unique($ips));
    }

    private function ipInCidr(string $ip, string $cidr): bool
    {
        if (! str_contains($cidr, '/')) {
            return $ip === $cidr;
        }

        [$subnet, $prefixStr] = explode('/', $cidr, 2);
        $ipBin = @inet_pton($ip);
        $subnetBin = @inet_pton($subnet);

        if ($ipBin === false || $subnetBin === false || strlen($ipBin) !== strlen($subnetBin)) {
            return false;
        }

        $prefix = (int) $prefixStr;
        $maxBits = strlen($ipBin) * 8;
        if ($prefix < 0 || $prefix > $maxBits) {
            return false;
        }

        $fullBytes = intdiv($prefix, 8);
        $remBits = $prefix % 8;

        if ($fullBytes > 0 && substr($ipBin, 0, $fullBytes) !== substr($subnetBin, 0, $fullBytes)) {
            return false;
        }

        if ($remBits === 0) {
            return true;
        }

        $mask = (0xFF << (8 - $remBits)) & 0xFF;

        return (ord($ipBin[$fullBytes]) & $mask) === (ord($subnetBin[$fullBytes]) & $mask);
    }
}
