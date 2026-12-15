<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('git_connections', function (Blueprint $table): void {
            $table->string('app_id', 64)->nullable()->after('account_or_host');
            $table->string('app_slug', 120)->nullable()->after('app_id');
            $table->string('html_url', 255)->nullable()->after('app_slug');
            $table->boolean('is_org')->default(false)->after('html_url');
            $table->text('last_error')->nullable()->after('status');
        });

        Schema::table('applications', function (Blueprint $table): void {
            $table->foreignUuid('git_connection_id')
                ->nullable()
                ->after('source_type')
                ->constrained('git_connections')
                ->nullOnDelete();
        });

        // Any pre-existing GitHub App rows created before the real Manifest flow have no credentials
        // and must truthfully report `pending_registration` instead of `connected`.
        DB::table('git_connections')
            ->where('provider', 'github_app')
            ->whereNull('credentials_encrypted')
            ->update(['status' => 'pending_registration']);
    }

    public function down(): void
    {
        Schema::table('applications', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('git_connection_id');
        });

        Schema::table('git_connections', function (Blueprint $table): void {
            $table->dropColumn([
                'app_id',
                'app_slug',
                'html_url',
                'is_org',
                'last_error',
            ]);
        });
    }
};
