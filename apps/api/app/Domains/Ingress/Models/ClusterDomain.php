<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $base_domain
 * @property bool $is_wildcard
 * @property string $dns_provider
 * @property string|null $dns_zone_id
 * @property string $ssl_status
 * @property Carbon|null $ssl_expires_at
 * @property bool $is_default
 * @property Carbon|null $last_verified_at
 */
class ClusterDomain extends Model
{
    use HasUuid7;

    protected $table = 'cluster_domains';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'base_domain',
        'is_wildcard',
        'dns_provider',
        'dns_zone_id',
        'ssl_status',
        'ssl_expires_at',
        'is_default',
        'last_verified_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'is_wildcard' => 'boolean',
            'is_default' => 'boolean',
            'ssl_expires_at' => 'datetime',
            'last_verified_at' => 'datetime',
        ];
    }
}
