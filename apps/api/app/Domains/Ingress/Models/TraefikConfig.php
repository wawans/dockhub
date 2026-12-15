<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $acme_email
 * @property string $dns_provider_preset
 * @property string $static_yaml
 * @property string $custom_dynamic_yaml
 * @property string|null $env_vars_encrypted
 * @property bool $restart_required
 * @property Carbon|null $last_restarted_at
 * @property string $updated_by
 * @property Carbon $updated_at
 */
class TraefikConfig extends Model
{
    use HasUuid7;

    protected $table = 'traefik_configs';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'acme_email',
        'dns_provider_preset',
        'static_yaml',
        'custom_dynamic_yaml',
        'env_vars_encrypted',
        'restart_required',
        'last_restarted_at',
        'updated_by',
    ];

    /** @var list<string> */
    protected $hidden = [
        'env_vars_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'env_vars_encrypted' => 'encrypted',
            'restart_required' => 'boolean',
            'last_restarted_at' => 'datetime',
        ];
    }
}
