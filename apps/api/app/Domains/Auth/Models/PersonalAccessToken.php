<?php

declare(strict_types=1);

namespace App\Domains\Auth\Models;

use App\Domains\Shared\Concerns\HasUuid7;
use Laravel\Sanctum\PersonalAccessToken as SanctumPersonalAccessToken;

class PersonalAccessToken extends SanctumPersonalAccessToken
{
    use HasUuid7;

    public $incrementing = false;

    protected $keyType = 'string';
}
