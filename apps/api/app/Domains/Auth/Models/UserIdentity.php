<?php

declare(strict_types=1);

namespace App\Domains\Auth\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * @property string $id
 * @property string $user_id
 * @property string $auth_provider_id
 * @property string $provider_subject
 * @property string $email
 * @property string|null $avatar_url
 * @property Carbon|null $last_login_at
 */
class UserIdentity extends Model
{
    use HasUuid7;

    protected $table = 'user_identities';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'user_id',
        'auth_provider_id',
        'provider_subject',
        'email',
        'avatar_url',
        'last_login_at',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'last_login_at' => 'datetime',
        ];
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    /**
     * @return BelongsTo<AuthProvider, $this>
     */
    public function provider(): BelongsTo
    {
        return $this->belongsTo(AuthProvider::class, 'auth_provider_id');
    }
}
