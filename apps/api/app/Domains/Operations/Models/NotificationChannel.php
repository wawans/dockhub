<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $type
 * @property string|null $provider_preset
 * @property string $name
 * @property string $target_summary
 * @property string $config_encrypted
 * @property bool $is_system_mailer
 * @property bool $is_enabled
 * @property Carbon|null $last_tested_at
 * @property string|null $last_test_status
 */
class NotificationChannel extends Model
{
    use HasUuid7;

    protected $table = 'notification_channels';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'type',
        'provider_preset',
        'name',
        'target_summary',
        'config_encrypted',
        'is_system_mailer',
        'is_enabled',
        'last_tested_at',
        'last_test_status',
    ];

    /** @var list<string> */
    protected $hidden = [
        'config_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'config_encrypted' => 'encrypted',
            'is_system_mailer' => 'boolean',
            'is_enabled' => 'boolean',
            'last_tested_at' => 'datetime',
        ];
    }
}
