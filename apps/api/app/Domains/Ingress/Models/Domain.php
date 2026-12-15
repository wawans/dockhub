<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string|null $cluster_domain_id
 * @property string|null $project_slug
 * @property string|null $environment_id
 * @property string|null $application_id
 * @property string $target_type
 * @property string|null $target_id
 * @property string $target_label
 * @property string $hostname
 * @property bool $is_primary
 * @property bool $redirect_to_primary
 * @property string $routing_mode
 * @property bool $cloudflare_proxied
 * @property string|null $cloudflare_record_id
 * @property string $dns_status
 * @property string $ssl_mode
 * @property string $ssl_status
 * @property Carbon|null $ssl_expires_at
 * @property-read Collection<int, TraefikRoute> $routes
 */
class Domain extends Model
{
    use HasUuid7;

    protected $table = 'domains';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'cluster_domain_id',
        'project_slug',
        'environment_id',
        'application_id',
        'target_type',
        'target_id',
        'target_label',
        'hostname',
        'is_primary',
        'redirect_to_primary',
        'routing_mode',
        'cloudflare_proxied',
        'cloudflare_record_id',
        'dns_status',
        'ssl_mode',
        'ssl_status',
        'ssl_expires_at',
        'custom_cert_encrypted',
        'custom_key_encrypted',
    ];

    /** @var list<string> */
    protected $hidden = [
        'custom_cert_encrypted',
        'custom_key_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'is_primary' => 'boolean',
            'redirect_to_primary' => 'boolean',
            'cloudflare_proxied' => 'boolean',
            'ssl_expires_at' => 'datetime',
            'custom_cert_encrypted' => 'encrypted',
            'custom_key_encrypted' => 'encrypted',
        ];
    }

    /**
     * @return HasMany<TraefikRoute, $this>
     */
    public function routes(): HasMany
    {
        return $this->hasMany(TraefikRoute::class, 'domain_id');
    }
}
