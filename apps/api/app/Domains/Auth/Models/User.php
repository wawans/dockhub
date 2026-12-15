<?php

declare(strict_types=1);

namespace App\Domains\Auth\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Carbon;
use Laravel\Sanctum\HasApiTokens;

/**
 * @property string $id
 * @property string $name
 * @property string $email
 * @property string|null $avatar_url
 * @property string|null $password_hash
 * @property string|null $two_factor_secret_encrypted
 * @property Carbon|null $two_factor_confirmed_at
 * @property string $theme_preference
 * @property string $locale_preference
 * @property bool $is_super_admin
 * @property Carbon|null $last_login_at
 * @property Carbon $created_at
 * @property Carbon $updated_at
 */
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, HasUuid7, Notifiable;

    protected $table = 'users';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'name',
        'email',
        'avatar_url',
        'password_hash',
        'two_factor_secret_encrypted',
        'two_factor_confirmed_at',
        'theme_preference',
        'locale_preference',
        'is_super_admin',
        'last_login_at',
    ];

    /** @var list<string> */
    protected $hidden = [
        'password_hash',
        'two_factor_secret_encrypted',
        'remember_token',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'two_factor_secret_encrypted' => 'encrypted',
            'two_factor_confirmed_at' => 'datetime',
            'is_super_admin' => 'boolean',
            'last_login_at' => 'datetime',
        ];
    }

    protected static function newFactory(): UserFactory
    {
        return UserFactory::new();
    }

    public function getAuthPassword(): string
    {
        return (string) ($this->password_hash ?? '');
    }

    public function getAuthPasswordName(): string
    {
        return 'password_hash';
    }

    public function hasTwoFactorEnabled(): bool
    {
        return $this->two_factor_secret_encrypted !== null && $this->two_factor_confirmed_at !== null;
    }

    /**
     * @return HasMany<UserIdentity, $this>
     */
    public function identities(): HasMany
    {
        return $this->hasMany(UserIdentity::class, 'user_id');
    }

    /**
     * @return HasMany<WorkspaceMember, $this>
     */
    public function memberships(): HasMany
    {
        return $this->hasMany(WorkspaceMember::class, 'user_id');
    }

    /**
     * @return BelongsToMany<Workspace, $this>
     */
    public function workspaces(): BelongsToMany
    {
        return $this->belongsToMany(Workspace::class, 'workspace_members', 'user_id', 'workspace_id')
            ->withPivot(['id', 'role_id'])
            ->withTimestamps();
    }
}
