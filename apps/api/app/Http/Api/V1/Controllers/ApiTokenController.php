<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Models\User;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ApiTokenController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $user = $this->user($request);

        $tokens = $user->tokens()
            ->orderByDesc('created_at')
            ->get()
            ->map(static fn ($token): array => [
                'id' => $token->id,
                'name' => $token->name,
                'prefix' => 'dh_'.substr((string) $token->token, 0, 8),
                'last_used_at' => $token->last_used_at?->toIso8601String(),
                'created_at' => $token->created_at?->toIso8601String(),
            ])
            ->values();

        return response()->json(['data' => $tokens]);
    }

    public function store(Request $request, RecordAuditLogAction $audit): JsonResponse
    {
        $user = $this->user($request);
        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
        ]);

        $newToken = $user->createToken(trim((string) $validated['name']));

        $audit->execute(
            action: 'auth.pat_created',
            actor: $user,
            targetType: 'personal_access_token',
            targetId: (string) $newToken->accessToken->id,
            metadata: ['name' => $newToken->accessToken->name],
        );

        return response()->json([
            'id' => $newToken->accessToken->id,
            'name' => $newToken->accessToken->name,
            'plain_text_token' => $newToken->plainTextToken,
            'prefix' => 'dh_'.substr((string) $newToken->accessToken->token, 0, 8),
            'last_used_at' => null,
            'created_at' => $newToken->accessToken->created_at?->toIso8601String(),
        ], 201);
    }

    public function destroy(Request $request, string $tokenId, RecordAuditLogAction $audit): JsonResponse
    {
        $user = $this->user($request);
        $deleted = $user->tokens()->where('id', $tokenId)->delete();
        if ($deleted === 0) {
            abort(404, 'API token not found.');
        }

        $audit->execute(
            action: 'auth.pat_revoked',
            actor: $user,
            targetType: 'personal_access_token',
            targetId: $tokenId,
        );

        return response()->json(null, 204);
    }

    private function user(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        return $user;
    }
}
