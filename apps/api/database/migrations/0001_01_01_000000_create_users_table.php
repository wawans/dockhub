<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('name', 120);
            $table->string('email', 255)->unique();
            $table->text('avatar_url')->nullable();
            $table->text('password_hash')->nullable();
            $table->text('two_factor_secret_encrypted')->nullable();
            $table->timestampTz('two_factor_confirmed_at')->nullable();
            $table->string('theme_preference', 16)->default('system');
            $table->string('locale_preference', 8)->default('en');
            $table->boolean('is_super_admin')->default(false);
            $table->timestampTz('last_login_at')->nullable();
            $table->rememberToken();
            $table->timestampsTz();
        });

        Schema::create('auth_providers', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('driver', 32);
            $table->string('name', 120);
            $table->text('discovery_url')->nullable();
            $table->text('client_id');
            $table->text('client_secret_encrypted');
            $table->text('scopes')->default('openid email profile');
            $table->jsonb('allowed_domains')->default('[]');
            $table->boolean('allow_auto_register')->default(false);
            $table->boolean('is_enabled')->default(false);
            $table->timestampsTz();
        });

        Schema::create('user_identities', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignUuid('auth_provider_id')->constrained('auth_providers')->cascadeOnDelete();
            $table->string('provider_subject', 255);
            $table->string('email', 255);
            $table->text('avatar_url')->nullable();
            $table->timestampTz('last_login_at')->nullable();
            $table->timestampsTz();

            $table->unique(['auth_provider_id', 'provider_subject']);
        });

        Schema::create('password_reset_tokens', function (Blueprint $table): void {
            $table->string('email', 255)->primary();
            $table->text('token_hash');
            $table->timestampTz('expires_at');
            $table->timestampTz('created_at')->useCurrent();
        });

        Schema::create('personal_access_tokens', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->string('tokenable_type', 64);
            $table->uuid('tokenable_id');
            $table->string('name');
            $table->string('token', 64)->unique();
            $table->jsonb('abilities')->nullable();
            $table->timestampTz('last_used_at')->nullable();
            $table->timestampTz('expires_at')->nullable();
            $table->timestampsTz();

            $table->index(['tokenable_type', 'tokenable_id']);
        });

        Schema::create('sessions', function (Blueprint $table): void {
            $table->string('id')->primary();
            $table->uuid('user_id')->nullable()->index();
            $table->string('ip_address', 45)->nullable();
            $table->text('user_agent')->nullable();
            $table->longText('payload');
            $table->integer('last_activity')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('sessions');
        Schema::dropIfExists('personal_access_tokens');
        Schema::dropIfExists('password_reset_tokens');
        Schema::dropIfExists('user_identities');
        Schema::dropIfExists('auth_providers');
        Schema::dropIfExists('users');
    }
};
