<?php

declare(strict_types=1);

namespace App\Domains\Workspaces\Models;

use App\Domains\Auth\Models\User;
use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $user_id
 * @property string $role_id
 */
class WorkspaceMember extends Model
{
    use HasUuid7;

    protected $table = 'workspace_members';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'user_id',
        'role_id',
    ];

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
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    /**
     * @return BelongsTo<WorkspaceRole, $this>
     */
    public function role(): BelongsTo
    {
        return $this->belongsTo(WorkspaceRole::class, 'role_id');
    }
}
