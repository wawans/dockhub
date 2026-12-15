<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $name
 * @property string $provider_preset
 * @property string $endpoint_url
 * @property string $region
 * @property string $bucket
 * @property string $prefix
 * @property bool $path_style
 * @property string $access_key_encrypted
 * @property string $secret_key_encrypted
 * @property string|null $restic_password_encrypted
 * @property bool $is_default
 * @property Carbon|null $last_tested_at
 * @property string|null $last_test_status
 * @property Carbon $created_at
 */
class BackupDestination extends Model
{
    use HasUuid7;

    protected $table = 'backup_destinations';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'provider_preset',
        'endpoint_url',
        'region',
        'bucket',
        'prefix',
        'path_style',
        'access_key_encrypted',
        'secret_key_encrypted',
        'restic_password_encrypted',
        'is_default',
        'last_tested_at',
        'last_test_status',
    ];

    /** @var list<string> */
    protected $hidden = [
        'access_key_encrypted',
        'secret_key_encrypted',
        'restic_password_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'path_style' => 'boolean',
            'is_default' => 'boolean',
            'access_key_encrypted' => 'encrypted',
            'secret_key_encrypted' => 'encrypted',
            'restic_password_encrypted' => 'encrypted',
            'last_tested_at' => 'datetime',
        ];
    }

    /**
     * @return BelongsToMany<BackupPolicy, $this>
     */
    public function policies(): BelongsToMany
    {
        return $this->belongsToMany(
            BackupPolicy::class,
            'backup_policy_destinations',
            'backup_destination_id',
            'backup_policy_id',
        );
    }
}
