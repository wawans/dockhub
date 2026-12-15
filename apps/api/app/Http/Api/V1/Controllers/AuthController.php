<?php

declare(strict_types=1);

namespace App\Http\Api\V1\Controllers;

use App\Domains\Auth\Actions\ConfirmSudoAction;
use App\Domains\Auth\Actions\ForgotPasswordAction;
use App\Domains\Auth\Actions\LoginAction;
use App\Domains\Auth\Actions\ResetPasswordAction;
use App\Domains\Auth\Models\PersonalAccessToken;
use App\Domains\Auth\Models\User;
use App\Domains\Auth\Services\TotpService;
use App\Domains\Security\Actions\RecordAuditLogAction;
use App\Domains\Security\Services\SudoModeService;
use App\Domains\Workspaces\Models\Workspace;
use App\Domains\Workspaces\Models\WorkspaceMember;
use App\Domains\Workspaces\Services\WorkspacePermissionResolver;
use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class AuthController extends Controller
{
    public function login(Request $request, LoginAction $loginAction, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
            'totp_code' => ['nullable', 'string', 'max:12'],
            'issue_token' => ['sometimes', 'boolean'],
            'device_name' => ['nullable', 'string', 'max:120'],
        ]);

        $result = $loginAction->execute(
            email: (string) $validated['email'],
            password: (string) $validated['password'],
            totpCode: isset($validated['totp_code']) ? (string) $validated['totp_code'] : null,
        );

        if ($result['requires_two_factor']) {
            return response()->json([
                'requires_two_factor' => true,
                'message' => 'Two-factor authentication code is required.',
            ], 202);
        }

        $user = $result['user'];

        if ($request->hasSession()) {
            Auth::guard('web')->login($user);
            $request->session()->regenerate();
        }

        $plainToken = null;
        if ((bool) ($validated['issue_token'] ?? false)) {
            $deviceName = (string) ($validated['device_name'] ?? 'api-client');
            $plainToken = $user->createToken($deviceName)->plainTextToken;
        }

        return response()->json([
            'user' => $this->formatCurrentUser($user, $resolver, null),
            'token' => $plainToken,
        ]);
    }

    public function logout(Request $request, SudoModeService $sudoMode, RecordAuditLogAction $audit): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $sudoMode->lock($user);

        $token = $user->currentAccessToken();
        if ($token instanceof PersonalAccessToken) {
            $token->delete();
        }

        if ($request->hasSession()) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        $audit->execute(
            action: 'auth.logout',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
        );

        return response()->json(['ok' => true]);
    }

    public function me(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $requestedWs = $request->header('X-Workspace-Id');

        return response()->json($this->formatCurrentUser($user, $resolver, $requestedWs));
    }

    public function updateProfile(
        Request $request,
        WorkspacePermissionResolver $resolver,
        RecordAuditLogAction $audit,
    ): JsonResponse {
        $user = $this->authenticatedUser($request);

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')->ignore($user->id)],
            'avatar_url' => [
                'nullable',
                'string',
                'max:350000',
                static function (string $attribute, mixed $value, callable $fail): void {
                    if (! is_string($value) || trim($value) === '') {
                        return;
                    }
                    $trimmed = trim($value);
                    if (str_starts_with($trimmed, 'data:')) {
                        if (preg_match('/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+\/=]+$/', $trimmed) !== 1) {
                            $fail('Avatar must be a PNG, JPEG, WebP, or GIF image.');
                        }

                        return;
                    }
                    if (strlen($trimmed) > 2048 || preg_match('/^https?:\/\/\S+$/i', $trimmed) !== 1) {
                        $fail('Avatar URL must be a valid HTTP/HTTPS URL or uploaded image.');
                    }
                },
            ],
            'theme_preference' => ['sometimes', 'in:light,dark,system'],
            'locale_preference' => ['sometimes', 'in:en,id'],
        ]);

        $avatarUrl = $user->avatar_url;
        if (array_key_exists('avatar_url', $validated)) {
            $rawAvatar = is_string($validated['avatar_url']) ? trim($validated['avatar_url']) : null;
            $avatarUrl = ($rawAvatar !== null && $rawAvatar !== '') ? $rawAvatar : null;
        }

        $user->forceFill([
            'name' => trim((string) $validated['name']),
            'email' => strtolower(trim((string) $validated['email'])),
            'avatar_url' => $avatarUrl,
            'theme_preference' => (string) ($validated['theme_preference'] ?? $user->theme_preference),
            'locale_preference' => (string) ($validated['locale_preference'] ?? $user->locale_preference),
        ])->save();

        $audit->execute(
            action: 'auth.profile_updated',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
        );

        return response()->json($this->formatCurrentUser($user, $resolver, $request->header('X-Workspace-Id')));
    }

    public function changePassword(Request $request, RecordAuditLogAction $audit): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $validated = $request->validate([
            'current_password' => ['required', 'string'],
            'new_password' => ['required', 'string', 'min:8', 'confirmed'],
        ]);

        if ($user->password_hash === null || ! Hash::check((string) $validated['current_password'], $user->password_hash)) {
            throw ValidationException::withMessages([
                'current_password' => ['Current password does not match.'],
            ]);
        }

        $user->forceFill([
            'password_hash' => Hash::make((string) $validated['new_password']),
        ])->save();

        $audit->execute(
            action: 'auth.password_changed',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
        );

        return response()->json(['ok' => true]);
    }

    public function switchWorkspace(Request $request, WorkspacePermissionResolver $resolver): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $validated = $request->validate([
            'workspace_id' => ['required', 'uuid'],
        ]);

        $workspace = $resolver->resolveActiveWorkspace($user, (string) $validated['workspace_id']);
        if ($workspace === null) {
            abort(403, 'You do not have access to the requested workspace.');
        }

        return response()->json($this->formatCurrentUser($user, $resolver, $workspace->id));
    }

    public function sudoStatus(Request $request, SudoModeService $sudoMode): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $remaining = $sudoMode->remainingSeconds($user);

        return response()->json([
            'active' => $remaining > 0,
            'remaining_seconds' => $remaining,
        ]);
    }

    public function confirmSudo(Request $request, ConfirmSudoAction $action): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $validated = $request->validate([
            'password' => ['nullable', 'string'],
            'totp_code' => ['nullable', 'string', 'max:12'],
        ]);

        $ttl = $action->execute(
            user: $user,
            password: isset($validated['password']) ? (string) $validated['password'] : null,
            totpCode: isset($validated['totp_code']) ? (string) $validated['totp_code'] : null,
        );

        return response()->json([
            'active' => true,
            'remaining_seconds' => $ttl,
        ]);
    }

    public function lockSudo(Request $request, SudoModeService $sudoMode): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $sudoMode->lock($user);

        return response()->json([
            'active' => false,
            'remaining_seconds' => 0,
        ]);
    }

    public function forgotPassword(Request $request, ForgotPasswordAction $action): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
        ]);

        $action->execute((string) $validated['email']);

        return response()->json([
            'message' => 'If an account matches that email, a password reset link has been sent.',
        ]);
    }

    public function resetPassword(Request $request, ResetPasswordAction $action): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'token' => ['required', 'string'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
        ]);

        $action->execute(
            email: (string) $validated['email'],
            token: (string) $validated['token'],
            newPassword: (string) $validated['password'],
        );

        return response()->json(['message' => 'Password has been reset successfully.']);
    }

    public function setupTwoFactor(Request $request, TotpService $totp): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $secret = $totp->generateSecret();

        $user->forceFill([
            'two_factor_secret_encrypted' => $secret,
            'two_factor_confirmed_at' => null,
        ])->save();

        return response()->json([
            'secret' => $secret,
            'provisioning_uri' => $totp->provisioningUri($user->email, $secret),
        ]);
    }

    public function confirmTwoFactor(Request $request, TotpService $totp, RecordAuditLogAction $audit): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $validated = $request->validate([
            'code' => ['required', 'string', 'max:12'],
        ]);

        $secret = $user->two_factor_secret_encrypted;
        if (! is_string($secret) || $secret === '' || ! $totp->verify($secret, (string) $validated['code'])) {
            throw ValidationException::withMessages([
                'code' => ['Invalid 6-digit verification code.'],
            ]);
        }

        $user->forceFill(['two_factor_confirmed_at' => now()])->save();

        $audit->execute(
            action: 'auth.2fa_enabled',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
        );

        return response()->json(['two_factor_enabled' => true]);
    }

    public function disableTwoFactor(Request $request, RecordAuditLogAction $audit): JsonResponse
    {
        $user = $this->authenticatedUser($request);
        $user->forceFill([
            'two_factor_secret_encrypted' => null,
            'two_factor_confirmed_at' => null,
        ])->save();

        $audit->execute(
            action: 'auth.2fa_disabled',
            actor: $user,
            targetType: 'user',
            targetId: $user->id,
        );

        return response()->json(['two_factor_enabled' => false]);
    }

    private function authenticatedUser(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            abort(401, 'Unauthenticated.');
        }

        return $user;
    }

    /**
     * @return array<string, mixed>
     */
    private function formatCurrentUser(User $user, WorkspacePermissionResolver $resolver, ?string $requestedWorkspaceId): array
    {
        $memberships = WorkspaceMember::query()
            ->with(['workspace', 'role'])
            ->where('user_id', $user->id)
            ->get();

        $workspaces = [];
        foreach ($memberships as $membership) {
            if ($membership->workspace instanceof Workspace) {
                $workspaces[] = [
                    'id' => $membership->workspace->id,
                    'name' => $membership->workspace->name,
                    'slug' => $membership->workspace->slug,
                    'role' => $membership->role !== null ? $membership->role->name : 'Member',
                ];
            }
        }

        $activeWorkspace = $resolver->resolveActiveWorkspace($user, $requestedWorkspaceId);

        $parts = array_values(array_filter(explode(' ', trim($user->name))));
        $initials = strtoupper(
            count($parts) >= 2
                ? substr($parts[0], 0, 1).substr($parts[1], 0, 1)
                : substr($user->name, 0, 2),
        );

        return [
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'initials' => $initials,
            'avatar_url' => $user->avatar_url,
            'is_super_admin' => $user->is_super_admin,
            'two_factor_enabled' => $user->hasTwoFactorEnabled(),
            'theme_preference' => $user->theme_preference,
            'locale_preference' => $user->locale_preference,
            'workspaces' => $workspaces,
            'active_workspace_id' => $activeWorkspace?->id,
            'permissions' => $resolver->permissionsFor($user, $activeWorkspace),
        ];
    }
}
