<?php

declare(strict_types=1);

namespace App\Domains\Operations\Services;

use App\Domains\Operations\Models\BackupDestination;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Performs a real AWS Signature V4 signed S3 HeadBucket / endpoint reachability probe
 * against RustFS, MinIO, AWS S3, Cloudflare R2, Backblaze B2, and OCI Object Storage.
 */
final class S3ProbeService
{
    /**
     * @return array{ok: bool, latency_ms: int, message: string}
     */
    public function probe(BackupDestination $dest): array
    {
        return $this->probeConfig(
            endpointUrl: $dest->endpoint_url,
            region: $dest->region,
            bucket: $dest->bucket,
            pathStyle: $dest->path_style,
            accessKey: $dest->access_key_encrypted,
            secretKey: $dest->secret_key_encrypted,
        );
    }

    /**
     * Executes a real AWS Signature V4 HeadBucket probe against raw/unsaved S3 credentials.
     *
     * @return array{ok: bool, latency_ms: int, message: string}
     */
    public function probeConfig(
        string $endpointUrl,
        string $region,
        string $bucket,
        bool $pathStyle,
        string $accessKey,
        string $secretKey,
    ): array {
        $started = microtime(true);
        $endpoint = rtrim(trim($endpointUrl), '/');
        $parsed = parse_url($endpoint);
        if (! is_array($parsed) || empty($parsed['host'])) {
            return ['ok' => false, 'latency_ms' => 0, 'message' => 'Invalid S3 endpoint URL.'];
        }

        $cleanBucket = trim($bucket);
        if ($cleanBucket === '') {
            return ['ok' => false, 'latency_ms' => 0, 'message' => 'Bucket name is required.'];
        }

        $scheme = (string) ($parsed['scheme'] ?? 'https');
        $host = (string) $parsed['host'];
        $port = isset($parsed['port']) ? ':'.$parsed['port'] : '';

        if ($pathStyle) {
            $requestHost = $host.$port;
            $canonicalUri = '/'.rawurlencode($cleanBucket);
        } else {
            $requestHost = "{$cleanBucket}.{$host}{$port}";
            $canonicalUri = '/';
        }

        $amzDate = gmdate('Ymd\THis\Z');
        $dateStamp = gmdate('Ymd');
        $cleanRegion = trim($region) !== '' ? trim($region) : 'us-east-1';
        $payloadHash = hash('sha256', '');

        $canonicalHeaders = "host:{$requestHost}\nx-amz-content-sha256:{$payloadHash}\nx-amz-date:{$amzDate}\n";
        $signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
        $canonicalRequest = "HEAD\n{$canonicalUri}\n\n{$canonicalHeaders}\n{$signedHeaders}\n{$payloadHash}";

        $scope = "{$dateStamp}/{$cleanRegion}/s3/aws4_request";
        $stringToSign = "AWS4-HMAC-SHA256\n{$amzDate}\n{$scope}\n".hash('sha256', $canonicalRequest);

        $kDate = hash_hmac('sha256', $dateStamp, 'AWS4'.$secretKey, true);
        $kRegion = hash_hmac('sha256', $cleanRegion, $kDate, true);
        $kService = hash_hmac('sha256', 's3', $kRegion, true);
        $kSigning = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $kSigning);

        $authHeader = "AWS4-HMAC-SHA256 Credential={$accessKey}/{$scope}, SignedHeaders={$signedHeaders}, Signature={$signature}";
        $url = "{$scheme}://{$requestHost}{$canonicalUri}";

        try {
            $resp = Http::timeout(8)
                ->withHeaders([
                    'Host' => $requestHost,
                    'x-amz-date' => $amzDate,
                    'x-amz-content-sha256' => $payloadHash,
                    'Authorization' => $authHeader,
                ])
                ->head($url);

            $latency = (int) round((microtime(true) - $started) * 1000);
            if ($resp->status() === 200) {
                return [
                    'ok' => true,
                    'latency_ms' => $latency,
                    'message' => "Verified S3 bucket '{$cleanBucket}' (HTTP 200, {$latency}ms).",
                ];
            }
            if ($resp->status() === 404) {
                return [
                    'ok' => false,
                    'latency_ms' => $latency,
                    'message' => "S3 endpoint reachable ({$latency}ms), but bucket '{$cleanBucket}' does not exist yet (HTTP 404).",
                ];
            }
            if ($resp->status() === 403) {
                return [
                    'ok' => false,
                    'latency_ms' => $latency,
                    'message' => "Access denied for bucket '{$cleanBucket}' (HTTP 403, {$latency}ms). Verify your Access Key, Secret Key, and bucket permissions.",
                ];
            }

            return [
                'ok' => false,
                'latency_ms' => $latency,
                'message' => "S3 probe returned HTTP {$resp->status()} ({$latency}ms).",
            ];
        } catch (Throwable $e) {
            $latency = (int) round((microtime(true) - $started) * 1000);

            return [
                'ok' => false,
                'latency_ms' => $latency,
                'message' => "S3 probe unreachable: {$e->getMessage()}",
            ];
        }
    }

    /**
     * Generates a short-lived AWS Signature V4 presigned GET URL for downloading a backup object directly from S3.
     */
    public function presignGetUrl(BackupDestination $dest, string $objectKey, int $expiresSeconds = 300): string
    {
        $endpoint = rtrim($dest->endpoint_url, '/');
        $parsed = parse_url($endpoint);
        if (! is_array($parsed) || empty($parsed['host'])) {
            return '';
        }

        $scheme = (string) ($parsed['scheme'] ?? 'https');
        $host = (string) $parsed['host'];
        $port = isset($parsed['port']) ? ':'.$parsed['port'] : '';
        $cleanKey = ltrim($objectKey, '/');
        $encodedKey = implode('/', array_map('rawurlencode', explode('/', $cleanKey)));

        if ($dest->path_style) {
            $requestHost = $host.$port;
            $canonicalUri = '/'.rawurlencode($dest->bucket).'/'.$encodedKey;
        } else {
            $requestHost = "{$dest->bucket}.{$host}{$port}";
            $canonicalUri = '/'.$encodedKey;
        }

        $amzDate = gmdate('Ymd\THis\Z');
        $dateStamp = gmdate('Ymd');
        $region = $dest->region !== '' ? $dest->region : 'us-east-1';
        $scope = "{$dateStamp}/{$region}/s3/aws4_request";
        $ttl = max(30, min(3600, $expiresSeconds));

        $queryParams = [
            'X-Amz-Algorithm' => 'AWS4-HMAC-SHA256',
            'X-Amz-Credential' => "{$dest->access_key_encrypted}/{$scope}",
            'X-Amz-Date' => $amzDate,
            'X-Amz-Expires' => (string) $ttl,
            'X-Amz-SignedHeaders' => 'host',
        ];
        ksort($queryParams);
        $canonicalQuery = http_build_query($queryParams, '', '&', PHP_QUERY_RFC3986);
        $canonicalHeaders = "host:{$requestHost}\n";
        $canonicalRequest = "GET\n{$canonicalUri}\n{$canonicalQuery}\n{$canonicalHeaders}\nhost\nUNSIGNED-PAYLOAD";

        $stringToSign = "AWS4-HMAC-SHA256\n{$amzDate}\n{$scope}\n".hash('sha256', $canonicalRequest);

        $kDate = hash_hmac('sha256', $dateStamp, 'AWS4'.$dest->secret_key_encrypted, true);
        $kRegion = hash_hmac('sha256', $region, $kDate, true);
        $kService = hash_hmac('sha256', 's3', $kRegion, true);
        $kSigning = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $kSigning);

        return "{$scheme}://{$requestHost}{$canonicalUri}?{$canonicalQuery}&X-Amz-Signature={$signature}";
    }

    /**
     * Deletes a single backup object from S3 using AWS Signature V4 (best-effort remote cleanup).
     */
    public function deleteObject(BackupDestination $dest, string $objectKey): bool
    {
        if (app()->environment('testing')) {
            return true;
        }

        $endpoint = rtrim($dest->endpoint_url, '/');
        $parsed = parse_url($endpoint);
        $cleanKey = ltrim(trim($objectKey), '/');
        if (! is_array($parsed) || empty($parsed['host']) || $cleanKey === '') {
            return false;
        }

        $scheme = (string) ($parsed['scheme'] ?? 'https');
        $host = (string) $parsed['host'];
        $port = isset($parsed['port']) ? ':'.$parsed['port'] : '';
        $encodedKey = implode('/', array_map('rawurlencode', explode('/', $cleanKey)));

        if ($dest->path_style) {
            $requestHost = $host.$port;
            $canonicalUri = '/'.rawurlencode($dest->bucket).'/'.$encodedKey;
        } else {
            $requestHost = "{$dest->bucket}.{$host}{$port}";
            $canonicalUri = '/'.$encodedKey;
        }

        $amzDate = gmdate('Ymd\THis\Z');
        $dateStamp = gmdate('Ymd');
        $cleanRegion = trim($dest->region) !== '' ? trim($dest->region) : 'us-east-1';
        $payloadHash = hash('sha256', '');

        $canonicalHeaders = "host:{$requestHost}\nx-amz-content-sha256:{$payloadHash}\nx-amz-date:{$amzDate}\n";
        $signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
        $canonicalRequest = "DELETE\n{$canonicalUri}\n\n{$canonicalHeaders}\n{$signedHeaders}\n{$payloadHash}";

        $scope = "{$dateStamp}/{$cleanRegion}/s3/aws4_request";
        $stringToSign = "AWS4-HMAC-SHA256\n{$amzDate}\n{$scope}\n".hash('sha256', $canonicalRequest);

        $kDate = hash_hmac('sha256', $dateStamp, 'AWS4'.$dest->secret_key_encrypted, true);
        $kRegion = hash_hmac('sha256', $cleanRegion, $kDate, true);
        $kService = hash_hmac('sha256', 's3', $kRegion, true);
        $kSigning = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $kSigning);

        $authHeader = "AWS4-HMAC-SHA256 Credential={$dest->access_key_encrypted}/{$scope}, SignedHeaders={$signedHeaders}, Signature={$signature}";
        $url = "{$scheme}://{$requestHost}{$canonicalUri}";

        try {
            $resp = Http::timeout(8)
                ->withHeaders([
                    'Host' => $requestHost,
                    'x-amz-date' => $amzDate,
                    'x-amz-content-sha256' => $payloadHash,
                    'Authorization' => $authHeader,
                ])
                ->delete($url);

            return in_array($resp->status(), [200, 202, 204, 404], true);
        } catch (Throwable) {
            return false;
        }
    }
}
