<?php

declare(strict_types=1);

namespace App\Domains\Projects\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Illuminate\Database\Eloquent\Model;

/**
 * @property string $id
 * @property string $workspace_id
 * @property string $scope_type
 * @property string $scope_id
 * @property string $key
 * @property string $value_encrypted
 * @property bool $is_secret
 * @property bool $is_build_time
 */
class EnvVariable extends Model
{
    use HasUuid7;

    protected $table = 'env_variables';

    public $incrementing = false;

    protected $keyType = 'string';

    /** @var list<string> */
    protected $fillable = [
        'workspace_id',
        'scope_type',
        'scope_id',
        'key',
        'value_encrypted',
        'is_secret',
        'is_build_time',
    ];

    /** @var list<string> */
    protected $hidden = [
        'value_encrypted',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'value_encrypted' => 'encrypted',
            'is_secret' => 'boolean',
            'is_build_time' => 'boolean',
        ];
    }
}
