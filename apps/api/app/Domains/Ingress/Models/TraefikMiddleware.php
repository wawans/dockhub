<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $name
 * @property string $type
 * @property array<string, string> $config
 * @property bool $is_system
 */
class TraefikMiddleware extends Model
{
    use HasUuid7;

    protected $table = 'traefik_middlewares';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'name',
        'type',
        'config',
        'is_system',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'config' => 'array',
            'is_system' => 'boolean',
        ];
    }
}
