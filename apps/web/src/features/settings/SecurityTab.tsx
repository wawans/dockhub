import { useSecuritySettings, useUpdateSecuritySettings } from '@/api/queries';
import type { DashboardAccessMode } from '@/api/types';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  Network,
  ShieldCheck,
  ShieldEllipsis,
} from 'lucide-react';
import { useEffect, useState } from 'react';

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const ACCESS_MODES: {
  id: DashboardAccessMode;
  title: string;
  badge?: string;
  description: string;
  icon: typeof Globe;
}[] = [
  {
    id: 'public',
    title: 'Public HTTPS',
    badge: 'Default',
    description:
      'Accessible from any browser over HTTPS with rate limiting and account protection.',
    icon: Globe,
  },
  {
    id: 'ip_allowlist',
    title: 'IP Allowlist',
    description:
      'Restrict dashboard and API sign-ins to specific office, VPN, or home IP ranges (CIDR).',
    icon: ShieldEllipsis,
  },
  {
    id: 'mesh_only',
    title: 'Mesh-Only Dashboard',
    description:
      'Only reachable through your private Tailscale, Headscale, or WireGuard mesh network.',
    icon: Network,
  },
];

const SUDO_PROTECTED_ACTIONS = [
  'Deleting a server from the cluster',
  'Updating dashboard access or backup encryption policy',
  'Revealing the Control Plane backup recovery key',
  'Modifying SSO/OIDC providers or custom workspace roles',
  'Starting a Control Plane self-update',
];

export function SecurityTab() {
  const toast = useToast();
  const { data: settings } = useSecuritySettings();
  const updateSettings = useUpdateSecuritySettings();
  const sudo = useSudoMode();

  const [accessMode, setAccessMode] = useState<DashboardAccessMode>('public');
  const [cidrText, setCidrText] = useState('');
  const [keyRevealed, setKeyRevealed] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setAccessMode(settings.dashboardAccessMode);
    setCidrText(settings.allowedCidrs.join('\n'));
  }, [settings]);

  const parsedCidrs = cidrText
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);

  const hasAccessChanges =
    settings !== undefined &&
    (accessMode !== settings.dashboardAccessMode ||
      parsedCidrs.join('\n') !== settings.allowedCidrs.join('\n'));

  const handleSaveAccessPolicy = () => {
    if (accessMode === 'ip_allowlist' && parsedCidrs.length === 0) {
      toast.push(
        'Allowlist required',
        'Add at least one IP address or CIDR range before saving IP Allowlist mode.',
        'info',
      );
      return;
    }

    sudo.requireSudo('update dashboard access policy', () => {
      updateSettings.mutate(
        {
          dashboardAccessMode: accessMode,
          allowedCidrs: parsedCidrs,
        },
        {
          onSuccess: (updated) => {
            const label =
              ACCESS_MODES.find((m) => m.id === updated.dashboardAccessMode)?.title ??
              updated.dashboardAccessMode;
            toast.push('Dashboard Access Policy Updated', `Active mode: ${label}`);
          },
        },
      );
    });
  };

  const handleRevealRecoveryKey = () => {
    if (keyRevealed) {
      setKeyRevealed(false);
      return;
    }
    sudo.requireSudo('reveal Control Plane backup recovery key', () => {
      setKeyRevealed(true);
      toast.push(
        'Recovery Key Revealed',
        'Store this key in a password manager separate from your S3 backup bucket.',
        'info',
      );
    });
  };

  const handleCopyRecoveryKey = () => {
    if (!settings) return;
    const doCopy = () => {
      void navigator.clipboard?.writeText(settings.recoveryKeyFull);
      setCopiedKey(true);
      toast.push('Recovery Key Copied', 'Save it safely offline or in your password manager.');
      window.setTimeout(() => setCopiedKey(false), 1800);
    };

    if (keyRevealed) {
      doCopy();
    } else {
      sudo.requireSudo('copy Control Plane backup recovery key', () => {
        setKeyRevealed(true);
        doCopy();
      });
    }
  };

  const handleToggleIncludeKey = (checked: boolean) => {
    sudo.requireSudo(
      checked
        ? 'include backup encryption key in S3 backups'
        : 'keep backup encryption key separate from S3 backups',
      () => {
        updateSettings.mutate(
          { includeEncryptionKeyInBackup: checked },
          {
            onSuccess: () => {
              toast.push(
                checked
                  ? 'Encryption Key Included in S3 Backup'
                  : 'Separate Recovery Key Mode Restored',
                checked
                  ? 'Self-contained S3 recovery enabled. Protect your S3 bucket access tightly.'
                  : 'Backup archives now require your separate Recovery Key to restore.',
                checked ? 'info' : 'success',
              );
            },
          },
        );
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <ShieldCheck className="size-4 text-brand" />
              <span>Dashboard Access Policy</span>
            </CardTitle>
            <CardDescription>
              Control how administrators and team members reach the Dockhub dashboard.
            </CardDescription>
            <CardAction>
              <Badge variant="outline" className="font-mono text-[11px]">
                Updated {settings?.updatedAt ?? '—'}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <RadioGroup
              value={accessMode}
              onValueChange={(v) => setAccessMode(v as DashboardAccessMode)}
              className="grid grid-cols-1 gap-3 md:grid-cols-3"
            >
              {ACCESS_MODES.map((mode) => {
                const Icon = mode.icon;
                const active = accessMode === mode.id;
                const inputId = `access-mode-${mode.id}`;
                return (
                  <Label
                    key={mode.id}
                    htmlFor={inputId}
                    className={`flex cursor-pointer flex-col items-start gap-2 rounded-lg border p-3.5 transition-colors ${
                      active
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-background hover:bg-muted/40'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <RadioGroupItem id={inputId} value={mode.id} />
                        <Icon className="size-4 text-brand" />
                      </div>
                      {mode.badge && (
                        <Badge variant="secondary" className="text-[10px]">
                          {mode.badge}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-semibold text-foreground">{mode.title}</span>
                      <span className="text-xs font-normal leading-relaxed text-muted-foreground">
                        {mode.description}
                      </span>
                    </div>
                  </Label>
                );
              })}
            </RadioGroup>

            {accessMode === 'ip_allowlist' && (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="security-cidr-list">Allowed IP Addresses / CIDRs</FieldLabel>
                  <Textarea
                    id="security-cidr-list"
                    rows={4}
                    value={cidrText}
                    onChange={(e) => setCidrText(e.target.value)}
                    placeholder={'100.64.0.0/10\n203.0.113.10/32'}
                    className="font-mono text-xs"
                  />
                  <FieldDescription>
                    Enter one IPv4/IPv6 CIDR per line. Always include your current IP or private
                    mesh subnet to avoid locking yourself out.
                  </FieldDescription>
                </Field>
              </FieldGroup>
            )}

            {accessMode === 'mesh_only' && (
              <Alert>
                <Network className="size-4" />
                <AlertTitle>Private mesh connection required</AlertTitle>
                <AlertDescription>
                  Make sure your device is connected to your Tailscale, Headscale, or WireGuard mesh
                  before enabling Mesh-Only mode. Public application routes continue serving traffic
                  normally.
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
          <CardFooter className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Protected by 15-minute Sudo confirmation.
            </span>
            <Button
              variant="default"
              size="sm"
              disabled={!hasAccessChanges || updateSettings.isPending}
              onClick={handleSaveAccessPolicy}
            >
              Save Access Policy
            </Button>
          </CardFooter>
        </Card>

        <Card className="justify-between">
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Lock className="size-4 text-brand" />
              <span>Sudo Mode (15 Minutes)</span>
            </CardTitle>
            <CardDescription>
              Temporary re-authentication window for sensitive administrative actions.
            </CardDescription>
            <CardAction>
              <StatusBadge
                status={sudo.isActive ? 'active' : 'stopped'}
                label={
                  sudo.isActive ? `Active · ${formatCountdown(sudo.remainingSeconds)}` : 'Locked'
                }
              />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
              {sudo.isActive ? (
                <p className="text-foreground">
                  Your identity is confirmed for{' '}
                  <span className="font-mono font-semibold tabular-nums">
                    {formatCountdown(sudo.remainingSeconds)}
                  </span>
                  . Sensitive changes will run immediately until the timer expires or you lock now.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Locked. You will be asked to confirm your password or 6-digit authenticator code
                  before performing critical operations.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Protected Actions
              </span>
              <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground">
                {SUDO_PROTECTED_ACTIONS.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </CardContent>
          <CardFooter>
            {sudo.isActive ? (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => {
                  sudo.lockNow();
                  toast.push(
                    'Sudo Mode Locked',
                    'Next critical action will require re-authentication.',
                    'info',
                  );
                }}
              >
                <Lock data-icon="inline-start" />
                <span>Lock Now</span>
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                className="w-full"
                onClick={() => sudo.requireSudo('unlock 15-minute Sudo session', () => undefined)}
              >
                <ShieldCheck data-icon="inline-start" />
                <span>Confirm Identity</span>
              </Button>
            )}
          </CardFooter>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <KeyRound className="size-4 text-brand" />
            <span>Control Plane Backup Encryption Key</span>
          </CardTitle>
          <CardDescription>
            Control how the encryption key for Control Plane configuration backups is managed for
            disaster recovery.
          </CardDescription>
          <CardAction>
            <Badge
              variant={settings?.includeEncryptionKeyInBackup ? 'outline' : 'secondary'}
              className="text-[11px]"
            >
              {settings?.includeEncryptionKeyInBackup
                ? 'Included in S3 Backup'
                : 'Separate Recovery Key (Recommended)'}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">
                Control Plane Recovery Key
              </span>
              <code className="break-all font-mono text-xs font-semibold text-foreground">
                {keyRevealed
                  ? (settings?.recoveryKeyFull ?? '—')
                  : (settings?.recoveryKeyPreview ?? 'dh_rec_••••••••••')}
              </code>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={handleRevealRecoveryKey}>
                {keyRevealed ? (
                  <>
                    <EyeOff data-icon="inline-start" />
                    <span>Hide Key</span>
                  </>
                ) : (
                  <>
                    <Eye data-icon="inline-start" />
                    <span>Reveal Key</span>
                  </>
                )}
              </Button>
              <Button size="sm" variant="outline" onClick={handleCopyRecoveryKey}>
                {copiedKey ? (
                  <>
                    <Check data-icon="inline-start" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy data-icon="inline-start" />
                    <span>Copy Key</span>
                  </>
                )}
              </Button>
            </div>
          </div>

          <Field orientation="horizontal" className="rounded-lg border border-border p-3.5">
            <FieldContent>
              <FieldLabel htmlFor="security-include-backup-key">
                Include encryption key in S3 backup
              </FieldLabel>
              <FieldDescription>
                Default OFF. Keep disabled so an S3 bucket leak alone cannot decrypt stored
                credentials. Enable only if you prefer single-file restore convenience without
                managing a separate Recovery Key.
              </FieldDescription>
            </FieldContent>
            <Switch
              id="security-include-backup-key"
              checked={Boolean(settings?.includeEncryptionKeyInBackup)}
              disabled={updateSettings.isPending}
              onCheckedChange={handleToggleIncludeKey}
            />
          </Field>

          {settings?.includeEncryptionKeyInBackup && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle>Reduced backup isolation enabled</AlertTitle>
              <AlertDescription>
                Your Control Plane encryption key is bundled with S3 backup archives. Anyone who
                obtains read access to your S3 backup bucket will be able to decrypt stored secrets.
                Lock down bucket permissions and enable object versioning.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
