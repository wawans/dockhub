<?php

declare(strict_types=1);

namespace App\Domains\Deployments\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $provider
 * @property string $name
 * @property string $account_or_host
 * @property string|null $app_id
 * @property string|null $app_slug
 * @property string|null $html_url
 * @property bool $is_org
 * @property string|null $installation_id
 * @property string|null $credentials_encrypted
 * @property string|null $public_key_preview
 * @property string $status
 * @property string|null $last_error
 * @property Carbon $created_at
 */
class GitConnection extends Model
{
    use HasUuid7;

    protected $table = 'git_connections';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'provider',
        'name',
        'account_or_host',
        'app_id',
        'app_slug',
        'html_url',
        'is_org',
        'installation_id',
        'credentials_encrypted',
        'public_key_preview',
        'status',
        'last_error',
    ];

    /** @var list<string> */
    protected $hidden = [
        'credentials_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'is_org' => 'boolean',
            'credentials_encrypted' => 'encrypted',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function decodedCredentials(): array
    {
        $raw = $this->credentials_encrypted;
        if (! is_string($raw) || trim($raw) === '') {
            return [];
        }

        try {
            $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);

            return is_array($decoded) ? $decoded : [];
        } catch (Throwable) {
            return [];
        }
    }
}
