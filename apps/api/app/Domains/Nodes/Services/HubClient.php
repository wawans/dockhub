<?php

declare(strict_types=1);

namespace App\Domains\Nodes\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Internal HTTP bridge client from Laravel 13 Control Plane to `dockhub-hub` (:9444).
 * Dispatches synchronous & asynchronous commands to connected worker agents over their
 * persistent outbound mTLS gRPC ControlChannel without exposing worker ports.
 */
final class HubClient
{
    /**
     * @return list<string>
     */
    public function connectedNodes(): array
    {
        $url = $this->baseUrl();
        if ($url === '') {
            return [];
        }

        try {
            $res = Http::timeout(3)
                ->withHeaders($this->headers())
                ->get("{$url}/internal/nodes");

            if (! $res->successful()) {
                return [];
            }

            $nodes = $res->json('nodes');

            return is_array($nodes) ? array_values(array_map('strval', $nodes)) : [];
        } catch (ConnectionException) {
            return [];
        }
    }

    public function isNodeConnected(string $nodeId): bool
    {
        return in_array($nodeId, $this->connectedNodes(), true);
    }

    /**
     * Dispatches a correlated command to a connected worker node and waits for its result.
     *
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>|null Returns null if hub/node is unreachable (offline dev mode), or structured result.
     */
    public function dispatchCommand(
        string $nodeId,
        string $type,
        array $payload,
        int $timeoutSeconds = 15,
        bool $requireConnected = false,
    ): ?array {
        $url = $this->baseUrl();
        if ($url === '') {
            if ($requireConnected) {
                throw new RuntimeException('Dockhub Hub URL is not configured.');
            }

            return null;
        }

        $commandId = (string) Str::uuid7();

        try {
            $res = Http::timeout($timeoutSeconds + 2)
                ->withHeaders($this->headers())
                ->post("{$url}/internal/nodes/{$nodeId}/command", [
                    'command_id' => $commandId,
                    'type' => $type,
                    'payload' => $payload,
                    'timeout_seconds' => $timeoutSeconds,
                ]);
        } catch (ConnectionException $e) {
            if ($requireConnected) {
                throw new RuntimeException("Unable to reach dockhub-hub: {$e->getMessage()}", 0, $e);
            }

            return null;
        }

        if ($res->status() === 404 || $res->status() === 503) {
            if ($requireConnected) {
                throw new RuntimeException((string) ($res->json('error') ?? 'Target server node is not connected to dockhub-hub.'));
            }

            return null;
        }

        if (! $res->successful()) {
            $msg = (string) ($res->json('error') ?? $res->body());
            throw new RuntimeException("Agent command '{$type}' failed: {$msg}");
        }

        $data = $res->json();

        return is_array($data) ? $data : ['ok' => true];
    }

    public function revokeNode(string $nodeId, ?string $certSerial = null): void
    {
        $url = $this->baseUrl();
        if ($url === '') {
            return;
        }

        try {
            Http::timeout(3)
                ->withHeaders($this->headers())
                ->post("{$url}/internal/nodes/{$nodeId}/revoke", [
                    'cert_serial' => $certSerial ?? '',
                ]);
        } catch (ConnectionException) {
            // Hub may not be running in isolated unit tests; DB token revocation is already persisted.
        }
    }

    private function baseUrl(): string
    {
        return rtrim((string) config('dockhub.hub_internal_url', ''), '/');
    }

    /**
     * @return array<string, string>
     */
    private function headers(): array
    {
        return [
            'Accept' => 'application/json',
            'X-Dockhub-Hub-Secret' => (string) config('dockhub.hub_internal_secret', ''),
        ];
    }
}
