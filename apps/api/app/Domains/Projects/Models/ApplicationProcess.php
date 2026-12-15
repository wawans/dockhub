<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Docker\Models\ResourcePlan;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property string $id
 * @property string $application_id
 * @property string $type
 * @property string $name
 * @property string|null $command
 * @property int $replicas
 * @property int|null $port
 * @property string|null $resource_plan_id
 * @property array<string, mixed>|null $custom_limits
 */
class ApplicationProcess extends Model
{
    use HasUuid7;

    protected $table = 'application_processes';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'application_id',
        'type',
        'name',
        'command',
        'replicas',
        'port',
        'resource_plan_id',
        'custom_limits',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'replicas' => 'integer',
            'port' => 'integer',
            'custom_limits' => 'array',
        ];
    }

    /**
     * @return BelongsTo<Application, $this>
     */
    public function application(): BelongsTo
    {
        return $this->belongsTo(Application::class, 'application_id');
    }

    /**
     * @return BelongsTo<ResourcePlan, $this>
     */
    public function resourcePlan(): BelongsTo
    {
        return $this->belongsTo(ResourcePlan::class, 'resource_plan_id');
    }
}
