<?php

declare(strict_types=1);

namespace App\Domains\Security\Models;

use App\Domains\Auth\Models\User;
use App\Domains\Shared\Concerns\HasUuid7;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * Immutable append-only audit log entry.
 *
 * @property string $id
 * @property string|null $workspace_id
 * @property string|null $actor_user_id
 * @property string $actor_type
 * @property string $action
 * @property string|null $target_type
 * @property string|null $target_id
 * @property string|null $ip_address
 * @property string|null $user_agent
 * @property array<string, mixed> $metadata
 * @property Carbon $created_at
 */
class AuditLog extends Model
{
    use HasUuid7;

    protected $table = 'audit_logs';

    public $incrementing = false;

    protected $keyType = 'string';

    public const UPDATED_AT = null;

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'actor_user_id',
        'actor_type',
        'action',
        'target_type',
        'target_id',
        'ip_address',
        'user_agent',
        'metadata',
        'created_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'metadata' => 'array',
            'created_at' => 'datetime',
        ];
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function actor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'actor_user_id');
    }

    /**
     * @return BelongsTo<Workspace, $this>
     */
    public function workspace(): BelongsTo
    {
        return $this->belongsTo(Workspace::class, 'workspace_id');
    }
}
