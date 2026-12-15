<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $source_application_id
 * @property string $target_type
 * @property string $target_id
 * @property string $target_engine
 * @property string $target_node_ip
 * @property int $target_port
 * @property string $env_prefix
 * @property array<int, string> $injected_keys
 */
class ResourceLink extends Model
{
    use HasUuid7;

    protected $table = 'resource_links';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'source_application_id',
        'target_type',
        'target_id',
        'target_engine',
        'target_node_ip',
        'target_port',
        'env_prefix',
        'injected_keys',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'target_port' => 'integer',
            'injected_keys' => 'array',
        ];
    }
}
