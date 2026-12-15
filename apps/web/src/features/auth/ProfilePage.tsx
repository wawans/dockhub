import {
  queryKeys,
  useApiTokens,
  useChangePassword,
  useConfirmTwoFactor,
  useCreateApiToken,
  useCurrentUser,
  useDisableTwoFactor,
  usePublicAuthProviders,
  useRevokeApiToken,
  useSetupTwoFactor,
  useStartSsoLink,
  useUnlinkUserIdentity,
  useUpdateProfile,
  useUserIdentities,
} from '@/api/queries';
import { Modal } from '@/components/patterns/ModalDialog';
import { PageHeader } from '@/components/patterns/PageHeader';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Link2,
  Lock,
  Plus,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_AVATAR_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

async function resizeAvatarFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image file.'));
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
    image.src = dataUrl;
  });

  const targetSize = 256;
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return dataUrl;
  }

  const side = Math.min(img.width, img.height);
  const sx = Math.max(0, Math.floor((img.width - side) / 2));
  const sy = Math.max(0, Math.floor((img.height - side) / 2));
  ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

  const webp = canvas.toDataURL('image/webp', 0.85);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

export function ProfilePage() {
  const toast = useToast();
  const sudo = useSudoMode();
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { data: user } = useCurrentUser();
  const { data: tokens = [] } = useApiTokens();
  const { data: publicProviders = [] } = usePublicAuthProviders();
  const { data: identitiesRes } = useUserIdentities();
  const updateProfile = useUpdateProfile();
  const changePassword = useChangePassword();
  const createToken = useCreateApiToken();
  const revokeToken = useRevokeApiToken();
  const setupTwoFactor = useSetupTwoFactor();
  const confirmTwoFactor = useConfirmTwoFactor();
  const disableTwoFactor = useDisableTwoFactor();
  const startSsoLink = useStartSsoLink();
  const unlinkIdentity = useUnlinkUserIdentity();

  const [name, setName] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [tokenModal, setTokenModal] = useState(false);
  const [tokenName, setTokenName] = useState('');
  const [createdToken, setCreatedToken] = useState<{ name: string; value: string } | null>(null);
  const [copiedPat, setCopiedPat] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  // 2FA setup modal state
  const [twoFactorModalOpen, setTwoFactorModalOpen] = useState(false);
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQrDataUrl, setTotpQrDataUrl] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [totpError, setTotpError] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const effectiveName = name ?? user?.name ?? '';
  const effectiveEmail = email ?? user?.email ?? '';
  const effectiveAvatar = avatarRemoved ? null : (avatarUrl ?? user?.avatarUrl ?? null);
  const linkedIdentities = identitiesRes?.data ?? [];
  const hasPassword = identitiesRes?.hasPassword ?? true;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linked = params.get('sso_linked');
    const ssoError = params.get('sso_error');
    if (linked) {
      toast.push('SSO Account Connected', `${linked} is now linked to your profile.`);
      void qc.invalidateQueries({ queryKey: queryKeys.userIdentities });
      params.delete('sso_linked');
      const next = params.toString();
      window.history.replaceState(
        {},
        '',
        next ? `${window.location.pathname}?${next}` : window.location.pathname,
      );
    } else if (ssoError) {
      toast.push('SSO Connection Failed', ssoError, 'error');
      params.delete('sso_error');
      const next = params.toString();
      window.history.replaceState(
        {},
        '',
        next ? `${window.location.pathname}?${next}` : window.location.pathname,
      );
    }
  }, [qc, toast]);

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_AVATAR_TYPES.has(file.type.toLowerCase())) {
      toast.push(
        'Unsupported Image Format',
        'Please upload a PNG, JPG, WebP, or GIF image.',
        'error',
      );
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      toast.push('Image Too Large', 'Avatar file must be 2 MB or smaller.', 'error');
      return;
    }
    try {
      const optimized = await resizeAvatarFile(file);
      setAvatarRemoved(false);
      setAvatarUrl(optimized);
    } catch (err) {
      toast.push(
        'Upload Failed',
        err instanceof Error ? err.message : 'Unable to process selected avatar image.',
        'error',
      );
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfile.mutate(
      { name: effectiveName, email: effectiveEmail, avatarUrl: effectiveAvatar },
      {
        onSuccess: () => {
          setAvatarRemoved(false);
          toast.push('Profile Updated', 'Name, email, and avatar saved.');
        },
        onError: (err) => {
          toast.push(
            'Profile Update Failed',
            err instanceof Error ? err.message : 'Unable to save profile changes.',
            'error',
          );
        },
      },
    );
  };

  const handleStartTwoFactorSetup = () => {
    setTotpError(null);
    setTotpCode('');
    setupTwoFactor.mutate(undefined, {
      onSuccess: async (res) => {
        setTotpSecret(res.secret);
        try {
          const qr = await QRCode.toDataURL(res.provisioningUri, { width: 200, margin: 2 });
          setTotpQrDataUrl(qr);
        } catch {
          setTotpQrDataUrl('');
        }
        setTwoFactorModalOpen(true);
      },
      onError: (err) => {
        toast.push(
          '2FA Setup Failed',
          err instanceof Error ? err.message : 'Unable to generate authenticator secret.',
          'error',
        );
      },
    });
  };

  const handleConfirmTwoFactor = () => {
    if (totpCode.trim().length !== 6) {
      setTotpError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setTotpError(null);
    confirmTwoFactor.mutate(totpCode.trim(), {
      onSuccess: () => {
        toast.push('2FA Enabled', 'Two-factor authentication is now active on your account.');
        setTwoFactorModalOpen(false);
        setTotpCode('');
      },
      onError: (err) => {
        setTotpError(err instanceof Error ? err.message : 'Invalid 6-digit verification code.');
      },
    });
  };

  const handleDisableTwoFactor = () => {
    sudo.requireSudo('disable two-factor authentication', () => {
      disableTwoFactor.mutate(undefined, {
        onSuccess: () => {
          toast.push('2FA Disabled', 'Two-factor authentication has been removed.', 'info');
        },
        onError: (err) => {
          toast.push(
            'Unable to Disable 2FA',
            err instanceof Error ? err.message : 'Failed to disable two-factor authentication.',
            'error',
          );
        },
      });
    });
  };

  const handleConnectSso = (providerId: string) => {
    startSsoLink.mutate(providerId, {
      onSuccess: (res) => {
        if (res.authorizationUrl) {
          window.location.href = res.authorizationUrl;
        }
      },
      onError: (err) => {
        toast.push(
          'Unable to Start SSO Link',
          err instanceof Error ? err.message : 'Could not initiate SSO linking flow.',
          'error',
        );
      },
    });
  };

  const handleDisconnectSso = (identityId: string, providerName: string) => {
    unlinkIdentity.mutate(identityId, {
      onSuccess: () => {
        toast.push(
          'SSO Disconnected',
          `${providerName} has been unlinked from your profile.`,
          'info',
        );
      },
      onError: (err) => {
        toast.push(
          'Disconnect Failed',
          err instanceof Error ? err.message : 'Unable to unlink SSO account.',
          'error',
        );
      },
    });
  };

  const handleChangePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    setPasswordError(null);
    changePassword.mutate(
      { currentPassword, newPassword },
      {
        onSuccess: () => {
          toast.push(
            'Password Changed',
            'Your password has been updated and other sessions revoked.',
          );
          setCurrentPassword('');
          setNewPassword('');
          setConfirmPassword('');
        },
        onError: (err) => {
          setPasswordError(err instanceof Error ? err.message : 'Unable to update password.');
        },
      },
    );
  };

  const openTokenModal = () => {
    setTokenName('');
    setCreatedToken(null);
    setCopiedPat(false);
    setTokenError(null);
    setTokenModal(true);
  };

  const closeTokenModal = () => {
    setTokenModal(false);
    setCreatedToken(null);
    setCopiedPat(false);
    setTokenError(null);
    setTokenName('');
  };

  const handleCreateToken = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenName.trim()) {
      setTokenError('Token name is required.');
      return;
    }
    setTokenError(null);
    createToken.mutate(tokenName.trim(), {
      onSuccess: (created) => {
        const revealed = created.plainTextToken ?? created.prefix;
        setCreatedToken({ name: created.name, value: revealed });
        setTokenName('');
        toast.push('API Token Created', `${created.name} — copy your token now.`);
      },
      onError: (err) => {
        const msg = err instanceof Error ? err.message : 'Unable to create API token.';
        setTokenError(msg);
        toast.push('Token Creation Failed', msg, 'error');
      },
    });
  };

  return (
    <>
      <PageHeader
        title="Profile & API Tokens"
        subtitle="Manage your avatar, account details, password, 2FA security, and Personal Access Tokens (PAT)."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Profile &amp; Avatar</CardTitle>
            <CardDescription>
              Your display identity shown in audit logs and workspace rosters.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveProfile} className="flex flex-col gap-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <Avatar className="size-16 rounded-lg">
                  {effectiveAvatar && <AvatarImage src={effectiveAvatar} alt={effectiveName} />}
                  <AvatarFallback className="rounded-lg bg-primary font-mono text-lg font-bold text-primary-foreground">
                    {user?.initials ?? 'WS'}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => void handleAvatarFile(e)}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload data-icon="inline-start" />
                      <span>Upload Avatar</span>
                    </Button>
                    {effectiveAvatar && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setAvatarUrl(null);
                          setAvatarRemoved(true);
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    PNG, JPG, or WebP up to 2 MB. Falls back to initials.
                  </p>
                </div>
              </div>

              <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="profile-name">Display Name</FieldLabel>
                  <Input
                    id="profile-name"
                    value={effectiveName}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="profile-email">Email Address</FieldLabel>
                  <Input
                    id="profile-email"
                    type="email"
                    value={effectiveEmail}
                    onChange={(e) => setEmail(e.target.value)}
                    className="font-mono"
                  />
                </Field>
              </FieldGroup>

              <div>
                <Button type="submit" variant="default" disabled={updateProfile.isPending}>
                  {updateProfile.isPending ? 'Saving...' : 'Save Profile'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="flex flex-col justify-between">
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <ShieldCheck className="size-4 text-status-success" />
              <span>2FA (TOTP)</span>
            </CardTitle>
            <CardDescription>
              Adds a 6-digit authenticator code check to your sign-in.
            </CardDescription>
            <CardAction>
              <StatusBadge
                status={user?.twoFactorEnabled ? 'active' : 'stopped'}
                label={user?.twoFactorEnabled ? 'Enabled' : 'Disabled'}
              />
            </CardAction>
          </CardHeader>
          <CardFooter>
            {user?.twoFactorEnabled ? (
              <Button
                variant="outline"
                size="sm"
                disabled={disableTwoFactor.isPending}
                onClick={handleDisableTwoFactor}
              >
                <ShieldOff data-icon="inline-start" />
                <span>{disableTwoFactor.isPending ? 'Disabling...' : 'Disable 2FA'}</span>
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                disabled={setupTwoFactor.isPending}
                onClick={handleStartTwoFactorSetup}
              >
                <ShieldCheck data-icon="inline-start" />
                <span>{setupTwoFactor.isPending ? 'Preparing...' : 'Enable 2FA'}</span>
              </Button>
            )}
          </CardFooter>
        </Card>
      </div>

      {/* Connected SSO / OIDC Accounts */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Link2 className="size-4 text-brand" />
            <span>Connected SSO Accounts</span>
          </CardTitle>
          <CardDescription>
            Link your account with enabled OAuth / OIDC single sign-on providers for one-click
            login.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {publicProviders.length === 0 && linkedIdentities.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No SSO / OIDC providers are currently enabled. Super Admins can configure Google,
              GitHub, or Generic OIDC under Settings &rarr; Authentication (SSO).
            </p>
          ) : (
            <>
              {publicProviders.map((provider) => {
                const linked = linkedIdentities.find((id) => id.providerId === provider.id);
                const cannotUnlink = !hasPassword && linkedIdentities.length <= 1;
                return (
                  <div
                    key={provider.id}
                    className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">{provider.name}</span>
                        <Badge variant="outline" className="font-mono text-[10px] uppercase">
                          {provider.driver}
                        </Badge>
                        {linked ? (
                          <StatusBadge status="active" label="Connected" />
                        ) : (
                          <Badge variant="secondary" className="text-[10px]">
                            Not connected
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-xs text-muted-foreground">
                        {linked ? linked.email : 'Connect to sign in with this identity provider.'}
                      </span>
                    </div>
                    {linked ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={unlinkIdentity.isPending || cannotUnlink}
                        title={
                          cannotUnlink
                            ? 'Set a local password before disconnecting your only sign-in method.'
                            : 'Disconnect SSO account'
                        }
                        onClick={() => handleDisconnectSso(linked.id, provider.name)}
                      >
                        <Unlink data-icon="inline-start" />
                        <span>Disconnect</span>
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={startSsoLink.isPending}
                        onClick={() => handleConnectSso(provider.id)}
                      >
                        <Link2 data-icon="inline-start" />
                        <span>Connect Account</span>
                      </Button>
                    )}
                  </div>
                );
              })}
              {linkedIdentities
                .filter((id) => !publicProviders.some((p) => p.id === id.providerId))
                .map((orphan) => {
                  const cannotUnlink = !hasPassword && linkedIdentities.length <= 1;
                  return (
                    <div
                      key={orphan.id}
                      className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {orphan.providerName}
                          </span>
                          <Badge variant="outline" className="font-mono text-[10px] uppercase">
                            {orphan.providerDriver}
                          </Badge>
                          <StatusBadge status="stopped" label="Provider Disabled" />
                        </div>
                        <span className="font-mono text-xs text-muted-foreground">
                          {orphan.email}
                        </span>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={unlinkIdentity.isPending || cannotUnlink}
                        onClick={() => handleDisconnectSso(orphan.id, orphan.providerName)}
                      >
                        <Unlink data-icon="inline-start" />
                        <span>Disconnect</span>
                      </Button>
                    </div>
                  );
                })}
            </>
          )}
        </CardContent>
      </Card>

      {/* Change Password Card */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Lock className="size-4 text-brand" />
            <span>Change Password</span>
          </CardTitle>
          <CardDescription>
            Minimum 8 characters. Updating your password revokes other active sessions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="flex flex-col gap-4">
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="pw-current">Current Password</FieldLabel>
                <PasswordInput
                  id="pw-current"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </Field>
              <Field data-invalid={Boolean(passwordError) || undefined}>
                <FieldLabel htmlFor="pw-new">New Password</FieldLabel>
                <PasswordInput
                  id="pw-new"
                  required
                  aria-invalid={Boolean(passwordError) || undefined}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </Field>
              <Field data-invalid={Boolean(passwordError) || undefined}>
                <FieldLabel htmlFor="pw-confirm">Confirm New Password</FieldLabel>
                <PasswordInput
                  id="pw-confirm"
                  required
                  aria-invalid={Boolean(passwordError) || undefined}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </Field>
            </FieldGroup>
            {passwordError && <FieldError>{passwordError}</FieldError>}
            <div>
              <Button type="submit" variant="default">
                Update Password
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Personal Access Tokens */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <KeyRound className="size-4 text-brand" />
            <span>Personal Access Tokens (PAT)</span>
          </CardTitle>
          <CardDescription>
            Used by the unified <code className="font-mono">dockhub</code> CLI and CI/CD webhooks.
          </CardDescription>
          <CardAction>
            <Button variant="default" size="sm" onClick={openTokenModal}>
              <Plus data-icon="inline-start" />
              <span>Create Token</span>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {tokens.map((tok) => (
            <div
              key={tok.id}
              className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{tok.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {tok.prefix} · Created {tok.createdAt} · Last used {tok.lastUsedAt}
                </span>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  revokeToken.mutate(tok.id, {
                    onSuccess: () => {
                      toast.push('Token Revoked', tok.name);
                    },
                    onError: (err) => {
                      toast.push(
                        'Revoke Failed',
                        err instanceof Error ? err.message : 'Unable to revoke API token.',
                        'error',
                      );
                    },
                  });
                }}
              >
                <Trash2 data-icon="inline-start" />
                <span>Revoke</span>
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Modal
        open={twoFactorModalOpen}
        title="Set Up Two-Factor Authentication (TOTP)"
        description="Scan this QR code with Google Authenticator, 1Password, or Authy, then enter the 6-digit code to confirm."
        onClose={() => setTwoFactorModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setTwoFactorModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={confirmTwoFactor.isPending || totpCode.trim().length !== 6}
              onClick={handleConfirmTwoFactor}
            >
              {confirmTwoFactor.isPending ? 'Verifying...' : 'Verify & Enable 2FA'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col items-center gap-4">
          {totpQrDataUrl && (
            <img
              src={totpQrDataUrl}
              alt="2FA Authenticator QR Code"
              className="size-48 rounded-lg border border-border p-1"
            />
          )}
          <Field className="w-full">
            <FieldLabel>Manual Setup Key (Base32)</FieldLabel>
            <div className="flex items-center gap-2">
              <Input readOnly value={totpSecret} className="font-mono text-xs" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(totpSecret);
                  setCopiedSecret(true);
                  toast.push('Copied', 'Authenticator setup key copied.');
                  window.setTimeout(() => setCopiedSecret(false), 1600);
                }}
              >
                {copiedSecret ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              </Button>
            </div>
            <FieldDescription>
              Use this key if you cannot scan the QR code with your camera.
            </FieldDescription>
          </Field>
          <Field className="flex w-full flex-col items-center">
            <FieldLabel>Verification Code</FieldLabel>
            <InputOTP
              maxLength={6}
              value={totpCode}
              onChange={(val) => {
                setTotpCode(val);
                if (totpError) setTotpError(null);
              }}
            >
              <InputOTPGroup>
                <InputOTPSlot index={0} />
                <InputOTPSlot index={1} />
                <InputOTPSlot index={2} />
                <InputOTPSlot index={3} />
                <InputOTPSlot index={4} />
                <InputOTPSlot index={5} />
              </InputOTPGroup>
            </InputOTP>
            {totpError && <FieldError>{totpError}</FieldError>}
          </Field>
        </div>
      </Modal>

      <Modal
        open={tokenModal}
        title={createdToken ? 'Copy Your Personal Access Token' : 'Create Personal Access Token'}
        description={
          createdToken
            ? `Token "${createdToken.name}" is ready. Store it securely now.`
            : 'Tokens inherit your current workspace role permissions.'
        }
        onClose={closeTokenModal}
        footer={
          createdToken ? (
            <Button variant="default" onClick={closeTokenModal}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={closeTokenModal}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={createToken.isPending}
                onClick={handleCreateToken}
              >
                {createToken.isPending ? 'Generating...' : 'Generate Token'}
              </Button>
            </>
          )
        }
      >
        {createdToken ? (
          <div className="flex flex-col gap-4">
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle className="text-xs">Shown Once Only</AlertTitle>
              <AlertDescription className="text-xs">
                Copy this personal access token now. For your security, you will not be able to view
                the full token again after closing this dialog.
              </AlertDescription>
            </Alert>
            <Field>
              <FieldLabel htmlFor="pat-created-value">Personal Access Token</FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="pat-created-value"
                  readOnly
                  value={createdToken.value}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(createdToken.value);
                    setCopiedPat(true);
                    toast.push('Token Copied', 'Personal access token copied to clipboard.');
                    window.setTimeout(() => setCopiedPat(false), 1800);
                  }}
                >
                  {copiedPat ? (
                    <Check data-icon="inline-start" className="text-status-success" />
                  ) : (
                    <Copy data-icon="inline-start" />
                  )}
                  <span>{copiedPat ? 'Copied' : 'Copy'}</span>
                </Button>
              </div>
              <FieldDescription>
                Use with <code className="font-mono">Authorization: Bearer &lt;token&gt;</code> or
                the <code className="font-mono">dockhub</code> CLI.
              </FieldDescription>
            </Field>
          </div>
        ) : (
          <form onSubmit={handleCreateToken}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="pat-name">Token Name</FieldLabel>
                <Input
                  id="pat-name"
                  required
                  placeholder="e.g. Workstation CLI"
                  value={tokenName}
                  onChange={(e) => {
                    setTokenName(e.target.value);
                    if (tokenError) setTokenError(null);
                  }}
                />
                {tokenError && <FieldError>{tokenError}</FieldError>}
              </Field>
            </FieldGroup>
          </form>
        )}
      </Modal>
    </>
  );
}
