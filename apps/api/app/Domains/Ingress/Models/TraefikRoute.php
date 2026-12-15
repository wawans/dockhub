<?php

declare(strict_types=1);

namespace App\Domains\Ingress\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property string $id
 * @property string $domain_id
 * @property string $path_prefix
 * @property string|null $target_service
 * @property int|null $target_port
 * @property int $priority
 * @property bool $force_https
 * @property bool $strip_prefix
 * @property string|null $healthcheck_path
 * @property bool $sticky_sessions
 * @property array<int, string> $middlewares
 * @property bool $is_enabled
 */
class TraefikRoute extends Model
{
    use HasUuid7;

    protected $table = 'traefik_routes';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'domain_id',
        'path_prefix',
        'target_service',
        'target_port',
        'priority',
        'force_https',
        'strip_prefix',
        'healthcheck_path',
        'sticky_sessions',
        'middlewares',
        'is_enabled',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'target_port' => 'integer',
            'priority' => 'integer',
            'force_https' => 'boolean',
            'strip_prefix' => 'boolean',
            'sticky_sessions' => 'boolean',
            'middlewares' => 'array',
            'is_enabled' => 'boolean',
        ];
    }

    /**
     * @return BelongsTo<Domain, $this>
     */
    public function domain(): BelongsTo
    {
        return $this->belongsTo(Domain::class, 'domain_id');
    }
}
