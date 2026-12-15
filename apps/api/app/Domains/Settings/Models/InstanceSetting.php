<?php

declare(strict_types=1);

namespace App\Domains\Settings\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string $id
 * @property string $instance_name
 * @property string|null $panel_url
 * @property string|null $hub_mesh_addr
 * @property string $default_mesh_provider
 * @property string $timezone
 * @property bool $sync_traefik_panel_config
 */
class InstanceSetting extends Model
{
    use HasUuid7;

    protected $table = 'instance_settings';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'instance_name',
        'panel_url',
        'hub_mesh_addr',
        'default_mesh_provider',
        'timezone',
        'sync_traefik_panel_config',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'sync_traefik_panel_config' => 'boolean',
        ];
    }
}
