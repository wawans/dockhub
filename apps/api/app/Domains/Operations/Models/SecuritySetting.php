<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $dashboard_access_mode
 * @property array<int, string> $allowed_cidrs
 * @property bool $include_encryption_key_in_backup
 * @property string $recovery_key_encrypted
 * @property Carbon $updated_at
 */
class SecuritySetting extends Model
{
    use HasUuid7;

    protected $table = 'security_settings';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'dashboard_access_mode',
        'allowed_cidrs',
        'include_encryption_key_in_backup',
        'recovery_key_encrypted',
    ];

    /** @var list<string> */
    protected $hidden = [
        'recovery_key_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'allowed_cidrs' => 'array',
            'include_encryption_key_in_backup' => 'boolean',
            'recovery_key_encrypted' => 'encrypted',
        ];
    }
}
