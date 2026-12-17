<?php

declare(strict_types=1);

namespace App\Domains\Nodes\Models;

use App\Domains\Auth\Models\User;
use App\Domains\Shared\Concerns\HasUuid7;
use App\Domains\Workspaces\Models\Workspace;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string|null $workspace_id
 * @property string $token_hash
 * @property string $mesh_provider
 * @property array<int, string> $preset_roles
 * @property int $preset_max_concurrent_builds
 * @property bool $preset_is_control_plane
 * @property int|null $max_uses
 * @property int $uses_count
 * @property Carbon|null $revoked_at
 * @property Carbon $expires_at
 * @property Carbon|null $used_at
 * @property string $created_by
 */
class NodeEnrollmentToken extends Model
{
    use HasUuid7;

    protected $table = 'node_enrollment_tokens';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'token_hash',
        'mesh_provider',
        'preset_roles',
        'preset_max_concurrent_builds',
        'preset_is_control_plane',
        'max_uses',
        'uses_count',
        'revoked_at',
        'expires_at',
        'used_at',
        'created_by',
    ];

    /** @var list<string> */
    protected $hidden = [
        'token_hash',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'preset_roles' => 'array',
            'preset_max_concurrent_builds' => 'integer',
            'preset_is_control_plane' => 'boolean',
            'max_uses' => 'integer',
            'uses_count' => 'integer',
            'revoked_at' => 'datetime',
            'expires_at' => 'datetime',
            'used_at' => 'datetime',
        ];
    }

    public function isUsable(): bool
    {
        if ($this->revoked_at !== null) {
            return false;
        }
        if ($this->expires_at->isPast()) {
            return false;
        }
        if ($this->max_uses !== null && $this->uses_count >= $this->max_uses) {
            return false;
        }

        return true;
    }

    /**
     * @return BelongsTo<Workspace, $this>
     */
    public function workspace(): BelongsTo
    {
        return $this->belongsTo(Workspace::class, 'workspace_id');
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
