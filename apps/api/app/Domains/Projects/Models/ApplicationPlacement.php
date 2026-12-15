<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Nodes\Models\Node;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property string $id
 * @property string $application_id
 * @property string $node_id
 * @property int $desired_replicas
 * @property int $weight
 * @property bool $is_primary
 */
class ApplicationPlacement extends Model
{
    use HasUuid7;

    protected $table = 'application_placements';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'application_id',
        'node_id',
        'desired_replicas',
        'weight',
        'is_primary',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'desired_replicas' => 'integer',
            'weight' => 'integer',
            'is_primary' => 'boolean',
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
     * @return BelongsTo<Node, $this>
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'node_id');
    }
}
