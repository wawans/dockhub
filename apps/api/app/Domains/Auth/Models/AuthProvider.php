<?php

declare(strict_types=1);

namespace App\Domains\Auth\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $driver
 * @property string $name
 * @property string|null $discovery_url
 * @property string $client_id
 * @property string $client_secret_encrypted
 * @property string $scopes
 * @property array<int, string> $allowed_domains
 * @property bool $allow_auto_register
 * @property bool $is_enabled
 * @property Carbon $created_at
 * @property Carbon $updated_at
 */
class AuthProvider extends Model
{
    use HasUuid7;

    protected $table = 'auth_providers';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'driver',
        'name',
        'discovery_url',
        'client_id',
        'client_secret_encrypted',
        'scopes',
        'allowed_domains',
        'allow_auto_register',
        'is_enabled',
    ];

    /** @var list<string> */
    protected $hidden = [
        'client_secret_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'client_secret_encrypted' => 'encrypted',
            'allowed_domains' => 'array',
            'allow_auto_register' => 'boolean',
            'is_enabled' => 'boolean',
        ];
    }

    /**
     * @return HasMany<UserIdentity, $this>
     */
    public function identities(): HasMany
    {
        return $this->hasMany(UserIdentity::class, 'auth_provider_id');
    }
}
