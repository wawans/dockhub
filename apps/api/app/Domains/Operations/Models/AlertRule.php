<?php

declare(strict_types=1);

namespace App\Domains\Operations\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $name
 * @property string $event_type
 * @property string $channels_summary
 * @property array<string, mixed> $threshold_config
 * @property array<int, string> $channel_ids
 * @property int $cooldown_minutes
 * @property bool $is_enabled
 */
class AlertRule extends Model
{
    use HasUuid7;

    protected $table = 'alert_rules';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'event_type',
        'channels_summary',
        'threshold_config',
        'channel_ids',
        'cooldown_minutes',
        'is_enabled',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'threshold_config' => 'array',
            'channel_ids' => 'array',
            'cooldown_minutes' => 'integer',
            'is_enabled' => 'boolean',
        ];
    }
}
