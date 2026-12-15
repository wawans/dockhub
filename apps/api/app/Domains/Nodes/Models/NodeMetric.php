<?php

declare(strict_types=1);

namespace App\Domains\Nodes\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * @property Carbon $ts
 * @property string $node_id
 * @property float $cpu_pct
 * @property int $mem_used_bytes
 * @property int $mem_total_bytes
 * @property int $disk_used_bytes
 * @property int $disk_total_bytes
 * @property int $net_rx_bps
 * @property int $net_tx_bps
 * @property float $load_1m
 */
class NodeMetric extends Model
{
    protected $table = 'node_metrics';

    public $timestamps = false;

    public $incrementing = false;

    /** @var list<string> */
    protected $fillable = [
        'ts',
        'node_id',
        'cpu_pct',
        'mem_used_bytes',
        'mem_total_bytes',
        'disk_used_bytes',
        'disk_total_bytes',
        'net_rx_bps',
        'net_tx_bps',
        'load_1m',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'ts' => 'datetime',
            'cpu_pct' => 'float',
            'mem_used_bytes' => 'integer',
            'mem_total_bytes' => 'integer',
            'disk_used_bytes' => 'integer',
            'disk_total_bytes' => 'integer',
            'net_rx_bps' => 'integer',
            'net_tx_bps' => 'integer',
            'load_1m' => 'float',
        ];
    }

    /**
     * @return BelongsTo<Node, $this>
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'node_id');
    }
}
