import { SMTP_PRESETS, SMTP_PRESET_DEFAULTS } from '@/api/presets';
import {
  useCreateNotificationChannel,
  useCurrentUser,
  useDeleteNotificationChannel,
  useNotificationChannels,
  useTestNotificationChannel,
  useTestSmtpDraft,
  useUpdateNotificationChannel,
} from '@/api/queries';
import type { NotificationChannelItem, NotificationChannelType, SmtpPresetId } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { ProviderPresetPicker } from '@/components/patterns/ProviderPresetPicker';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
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
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function SmtpNotificationsTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: currentUser } = useCurrentUser();
  const { data: channels = [] } = useNotificationChannels();
  const createChannel = useCreateNotificationChannel();
  const updateChannel = useUpdateNotificationChannel();
  const deleteChannel = useDeleteNotificationChannel();
  const testChannel = useTestNotificationChannel();
  const testSmtpDraft = useTestSmtpDraft();

  const existingSystem = channels.find((c) => c.isSystemMailer);
  const hydratedRef = useRef(false);

  // Global System SMTP state
  const [smtpPreset, setSmtpPreset] = useState<SmtpPresetId>('resend');
  const [smtpHost, setSmtpHost] = useState(SMTP_PRESET_DEFAULTS.resend.host);
  const [smtpPort, setSmtpPort] = useState(SMTP_PRESET_DEFAULTS.resend.port);
  const [smtpEncryption, setSmtpEncryption] = useState<'ssl' | 'tls' | 'none'>(
    SMTP_PRESET_DEFAULTS.resend.encryption,
  );
  const [smtpUsername, setSmtpUsername] = useState(SMTP_PRESET_DEFAULTS.resend.username);
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpFromName, setSmtpFromName] = useState('Dockhub Alerts');
  const [smtpFromAddress, setSmtpFromAddress] = useState('');
  const [testRecipient, setTestRecipient] = useState('');

  useEffect(() => {
    if (currentUser?.email && !testRecipient) {
      setTestRecipient(currentUser.email);
    }
  }, [currentUser?.email, testRecipient]);

  useEffect(() => {
    if (hydratedRef.current || !existingSystem) return;
    hydratedRef.current = true;
    if (existingSystem.providerPreset) {
      setSmtpPreset(existingSystem.providerPreset);
    }
    const cfg = existingSystem.config ?? {};
    if (typeof cfg.host === 'string' && cfg.host) setSmtpHost(cfg.host);
    if (cfg.port !== undefined && String(cfg.port)) setSmtpPort(String(cfg.port));
    if (cfg.encryption === 'ssl' || cfg.encryption === 'tls' || cfg.encryption === 'none') {
      setSmtpEncryption(cfg.encryption);
    }
    if (typeof cfg.username === 'string') setSmtpUsername(cfg.username);
    const savedFromName = cfg.fromName ?? cfg.from_name;
    if (typeof savedFromName === 'string' && savedFromName) setSmtpFromName(savedFromName);
    const savedFromAddr = cfg.fromAddress ?? cfg.from_address ?? cfg.fromEmail;
    if (typeof savedFromAddr === 'string' && savedFromAddr) setSmtpFromAddress(savedFromAddr);
  }, [existingSystem]);

  // Notification Channel CRUD modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<NotificationChannelItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NotificationChannelItem | null>(null);

  const [chName, setChName] = useState('');
  const [chType, setChType] = useState<NotificationChannelType>('telegram');
  const [chEndpoint, setChEndpoint] = useState('');
  const [chSecret, setChSecret] = useState('');
  const [chEnabled, setChEnabled] = useState(true);

  const handleSelectSmtpPreset = (presetId: SmtpPresetId) => {
    setSmtpPreset(presetId);
    const defaults = SMTP_PRESET_DEFAULTS[presetId];
    setSmtpHost(defaults.host);
    setSmtpPort(defaults.port);
    setSmtpEncryption(defaults.encryption);
    setSmtpUsername(defaults.username);
  };

  const handleSaveSystemSmtp = () => {
    const targetSummary = `${smtpHost || 'custom'}:${smtpPort} (${smtpEncryption.toUpperCase()}) · ${smtpFromAddress}`;
    const config: Record<string, string | boolean> = {
      host: smtpHost.trim(),
      port: smtpPort.trim(),
      encryption: smtpEncryption,
      username: smtpUsername.trim(),
      fromName: smtpFromName.trim(),
      fromAddress: smtpFromAddress.trim(),
    };
    if (smtpPassword.trim() !== '') {
      config.password = smtpPassword.trim();
    }

    if (existingSystem) {
      updateChannel.mutate(
        {
          id: existingSystem.id,
          input: { providerPreset: smtpPreset, targetSummary, config },
        },
        {
          onSuccess: () => {
            setSmtpPassword('');
            toast.push('System SMTP Saved', 'SMTP settings saved securely.');
          },
          onError: (err) =>
            toast.push(
              'Save Failed',
              err instanceof Error ? err.message : 'Unable to save SMTP settings.',
              'error',
            ),
        },
      );
      return;
    }

    createChannel.mutate(
      {
        name: `System SMTP (${smtpPreset.toUpperCase()})`,
        type: 'smtp',
        providerPreset: smtpPreset,
        targetSummary,
        config,
        isSystemMailer: true,
        isEnabled: true,
      },
      {
        onSuccess: () => {
          setSmtpPassword('');
          toast.push('System SMTP Saved', 'SMTP settings saved securely.');
        },
        onError: (err) =>
          toast.push(
            'Save Failed',
            err instanceof Error ? err.message : 'Unable to save SMTP settings.',
            'error',
          ),
      },
    );
  };

  const handleSendTestEmail = () => {
    const recipient = (testRecipient.trim() || currentUser?.email || '').trim();
    if (!smtpHost.trim() || !smtpFromAddress.trim()) {
      toast.push(
        'Missing SMTP Details',
        'SMTP Host and From Address are required before sending a test email.',
        'error',
      );
      return;
    }
    if (!recipient) {
      toast.push(
        'Missing Recipient Email',
        'Enter a Test Recipient Email address to receive the test email.',
        'error',
      );
      return;
    }

    testSmtpDraft.mutate(
      {
        channelId: existingSystem?.id,
        host: smtpHost.trim(),
        port: Number(smtpPort) || 587,
        encryption: smtpEncryption,
        username: smtpUsername.trim() || undefined,
        password: smtpPassword.trim() || undefined,
        fromName: smtpFromName.trim() || undefined,
        fromAddress: smtpFromAddress.trim(),
        recipientEmail: recipient,
      },
      {
        onSuccess: (res) => {
          toast.push(
            res.ok ? 'Test Email Sent' : 'Test Email Failed',
            res.message,
            res.ok ? 'success' : 'error',
          );
        },
        onError: (err) => {
          toast.push(
            'Test Email Failed',
            err instanceof Error ? err.message : 'Unable to deliver test email.',
            'error',
          );
        },
      },
    );
  };

  const openCreateChannel = () => {
    setEditing(null);
    setChName('');
    setChType('telegram');
    setChEndpoint('');
    setChSecret('');
    setChEnabled(true);
    setModalOpen(true);
  };

  const openEditChannel = (ch: NotificationChannelItem) => {
    setEditing(ch);
    setChName(ch.name);
    setChType(ch.type);
    setChEndpoint(
      String(ch.config.webhookUrl ?? ch.config.chatId ?? ch.config.host ?? ch.targetSummary),
    );
    setChSecret('');
    setChEnabled(ch.isEnabled);
    setModalOpen(true);
  };

  const handleSaveChannel = () => {
    if (!chName.trim() || !chEndpoint.trim()) return;
    const summary = chType === 'telegram' ? `Chat ID ${chEndpoint.trim()}` : chEndpoint.trim();
    const config: Record<string, string | boolean> =
      chType === 'telegram'
        ? { chatId: chEndpoint.trim(), ...(chSecret.trim() ? { botToken: chSecret.trim() } : {}) }
        : chType === 'smtp'
          ? { host: chEndpoint.trim() }
          : {
              webhookUrl: chEndpoint.trim(),
              ...(chSecret.trim() ? { signingSecret: chSecret.trim() } : {}),
            };

    if (editing) {
      updateChannel.mutate(
        {
          id: editing.id,
          input: {
            name: chName.trim(),
            type: chType,
            targetSummary: summary,
            config,
            isEnabled: chEnabled,
          },
        },
        {
          onSuccess: () => {
            toast.push('Channel Updated', chName.trim());
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createChannel.mutate(
      {
        name: chName.trim(),
        type: chType,
        providerPreset: chType === 'smtp' ? 'custom' : null,
        targetSummary: summary,
        config,
        isSystemMailer: false,
        isEnabled: chEnabled,
      },
      {
        onSuccess: (created) => {
          toast.push('Notification Channel Added', created.name);
          setModalOpen(false);
        },
      },
    );
  };

  const columns: ColumnDef<NotificationChannelItem>[] = [
    {
      key: 'name',
      header: 'Channel',
      cell: (c) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{c.name}</span>
            {c.isSystemMailer && (
              <Badge variant="secondary" className="font-mono text-[10px]">
                System Mailer
              </Badge>
            )}
          </div>
          <span className="font-mono text-xs text-muted-foreground">{c.targetSummary}</span>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      cell: (c) => (
        <Badge variant="outline" className="font-mono text-[11px] uppercase">
          {c.type}
        </Badge>
      ),
    },
    {
      key: 'enabled',
      header: 'Enabled',
      cell: (c) => (
        <Switch
          checked={c.isEnabled}
          aria-label={`Toggle ${c.name}`}
          onCheckedChange={(checked) =>
            updateChannel.mutate(
              { id: c.id, input: { isEnabled: checked } },
              {
                onSuccess: () =>
                  toast.push(checked ? 'Channel Enabled' : 'Channel Disabled', c.name, 'info'),
              },
            )
          }
        />
      ),
    },
    {
      key: 'tested',
      header: 'Last Tested',
      hideBelowXl: true,
      cell: (c) => (
        <div className="flex items-center gap-2">
          {c.lastTestStatus ? (
            <StatusBadge
              status={c.lastTestStatus}
              label={c.lastTestStatus === 'healthy' ? 'Passed' : 'Failed'}
            />
          ) : c.lastTestedAt ? (
            <StatusBadge status="healthy" label="Passed" />
          ) : (
            <Badge variant="outline" className="text-[10px] text-muted-foreground">
              Untested
            </Badge>
          )}
          <span className="font-mono text-xs text-muted-foreground">
            {c.lastTestedAt ?? 'Never'}
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (c) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={testChannel.isPending}
            onClick={() =>
              testChannel.mutate(
                { id: c.id, recipientEmail: testRecipient.trim() || undefined },
                {
                  onSuccess: (res) =>
                    toast.push(
                      res.ok ? 'Test Dispatched' : 'Test Failed',
                      res.message,
                      res.ok ? 'success' : 'error',
                    ),
                  onError: (err) =>
                    toast.push(
                      'Test Failed',
                      err instanceof Error ? err.message : 'Unable to send test notification.',
                      'error',
                    ),
                },
              )
            }
          >
            <Send data-icon="inline-start" />
            <span>Test</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openEditChannel(c)}>
            <Pencil data-icon="inline-start" />
            <span>Edit</span>
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={c.isSystemMailer}
            title={
              c.isSystemMailer ? 'Primary system SMTP mailer cannot be deleted' : 'Delete channel'
            }
            onClick={() => setDeleteTarget(c)}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Global System SMTP Mailer */}
      <Card>
        <CardHeader>
          <CardTitle>Global System SMTP Mailer</CardTitle>
          <CardDescription>
            Used for password resets, user invitations, and alert emails. Selecting a preset
            pre-fills default values; all fields remain fully editable.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ProviderPresetPicker
            items={SMTP_PRESETS}
            value={smtpPreset}
            onChange={handleSelectSmtpPreset}
          />
          <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="smtp-host">SMTP Host</FieldLabel>
              <Input
                id="smtp-host"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder="smtp.example.com"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="smtp-port">SMTP Port</FieldLabel>
              <Input
                id="smtp-port"
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
                placeholder="587"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel>Encryption</FieldLabel>
              <Select
                value={smtpEncryption}
                onValueChange={(v) => setSmtpEncryption(v as 'ssl' | 'tls' | 'none')}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="tls">TLS (STARTTLS)</SelectItem>
                    <SelectItem value="ssl">SSL / TLS (Implicit)</SelectItem>
                    <SelectItem value="none">None</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="smtp-user">Username</FieldLabel>
              <Input
                id="smtp-user"
                value={smtpUsername}
                onChange={(e) => setSmtpUsername(e.target.value)}
                placeholder="SMTP username or API key user"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="smtp-pass">Password / API Key</FieldLabel>
              <PasswordInput
                id="smtp-pass"
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                placeholder={
                  existingSystem?.hasSecret
                    ? 'Saved — leave blank to keep existing'
                    : '••••••••••••'
                }
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="smtp-from-name">From Name</FieldLabel>
              <Input
                id="smtp-from-name"
                value={smtpFromName}
                onChange={(e) => setSmtpFromName(e.target.value)}
                placeholder="Dockhub"
              />
            </Field>
            <Field className="sm:col-span-2 lg:col-span-2">
              <FieldLabel htmlFor="smtp-from-addr">From Address</FieldLabel>
              <Input
                id="smtp-from-addr"
                type="email"
                value={smtpFromAddress}
                onChange={(e) => setSmtpFromAddress(e.target.value)}
                placeholder="noreply@yourdomain.com"
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="smtp-test-recipient">Test Recipient Email</FieldLabel>
              <Input
                id="smtp-test-recipient"
                type="email"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder={currentUser?.email ?? 'you@yourdomain.com'}
                className="font-mono"
              />
              <FieldDescription>
                Destination address used when clicking Send Test Email.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            disabled={testSmtpDraft.isPending}
            onClick={handleSendTestEmail}
          >
            <Send data-icon="inline-start" />
            <span>{testSmtpDraft.isPending ? 'Sending...' : t('actions.sendTestEmail')}</span>
          </Button>
          <Button
            variant="default"
            disabled={createChannel.isPending || updateChannel.isPending}
            onClick={handleSaveSystemSmtp}
          >
            {t('actions.save')}
          </Button>
        </CardFooter>
      </Card>

      {/* Notification Channels CRUD List */}
      <ResponsiveDataTable
        title="Notification Channels"
        headerAction={
          <Button variant="default" size="sm" onClick={openCreateChannel}>
            <Plus data-icon="inline-start" />
            <span>Add Channel</span>
          </Button>
        }
        rows={channels}
        rowKey={(c) => c.id}
        columns={columns}
        renderMobileCard={(c) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-sm">{c.name}</span>
                <Badge variant="outline" className="font-mono text-[10px] uppercase">
                  {c.type}
                </Badge>
              </div>
              <Switch
                checked={c.isEnabled}
                onCheckedChange={(checked) =>
                  updateChannel.mutate({ id: c.id, input: { isEnabled: checked } })
                }
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">{c.targetSummary}</span>
              {c.lastTestStatus ? (
                <StatusBadge
                  status={c.lastTestStatus}
                  label={c.lastTestStatus === 'healthy' ? 'Passed' : 'Failed'}
                />
              ) : (
                <Badge variant="outline" className="text-[10px] text-muted-foreground">
                  Untested
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                disabled={testChannel.isPending}
                onClick={() =>
                  testChannel.mutate(
                    { id: c.id, recipientEmail: testRecipient.trim() || undefined },
                    {
                      onSuccess: (res) =>
                        toast.push(
                          res.ok ? 'Test Dispatched' : 'Test Failed',
                          res.message,
                          res.ok ? 'success' : 'error',
                        ),
                      onError: (err) =>
                        toast.push(
                          'Test Failed',
                          err instanceof Error ? err.message : 'Unable to send test notification.',
                          'error',
                        ),
                    },
                  )
                }
              >
                <Send data-icon="inline-start" />
                <span>Test</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => openEditChannel(c)}>
                <Pencil data-icon="inline-start" />
                <span>Edit</span>
              </Button>
              {!c.isSystemMailer && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(c)}>
                  <Trash2 data-icon="inline-start" />
                  <span>Delete</span>
                </Button>
              )}
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        title={editing ? `Edit Channel — ${editing.name}` : 'Add Notification Channel'}
        description="Configure Telegram, Discord, Slack, Webhook, or additional SMTP alert destinations."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSaveChannel}>
              {editing ? 'Save Changes' : 'Add Channel'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel>Channel Type</FieldLabel>
            <Select
              value={chType}
              onValueChange={(v) => setChType(v as NotificationChannelType)}
              disabled={Boolean(editing)}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="telegram">Telegram Bot</SelectItem>
                  <SelectItem value="discord">Discord Webhook</SelectItem>
                  <SelectItem value="slack">Slack Webhook</SelectItem>
                  <SelectItem value="webhook">Custom HTTP Webhook</SelectItem>
                  <SelectItem value="smtp">Additional SMTP Channel</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="ch-name">Display Name</FieldLabel>
            <Input
              id="ch-name"
              value={chName}
              onChange={(e) => setChName(e.target.value)}
              placeholder="e.g. Ops Telegram Alerts"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="ch-endpoint">
              {chType === 'telegram'
                ? 'Telegram Chat ID'
                : chType === 'smtp'
                  ? 'SMTP Host'
                  : 'Webhook URL'}
            </FieldLabel>
            <Input
              id="ch-endpoint"
              value={chEndpoint}
              onChange={(e) => setChEndpoint(e.target.value)}
              placeholder={
                chType === 'telegram' ? '-100192837465' : 'https://hooks.example.com/...'
              }
              className="font-mono"
            />
          </Field>
          {(chType === 'telegram' || chType === 'webhook') && (
            <Field>
              <FieldLabel htmlFor="ch-secret">
                {chType === 'telegram' ? 'Bot Token' : 'Signing Secret (Optional)'}
              </FieldLabel>
              <PasswordInput
                id="ch-secret"
                value={chSecret}
                onChange={(e) => setChSecret(e.target.value)}
                placeholder={editing ? 'Leave blank to keep existing secret' : '••••••••••••'}
                className="font-mono"
              />
            </Field>
          )}
          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="ch-enabled">Channel Enabled</FieldLabel>
              <FieldDescription>
                Active channels receive cluster alerts matched by your Alert Rules.
              </FieldDescription>
            </FieldContent>
            <Switch id="ch-enabled" checked={chEnabled} onCheckedChange={setChEnabled} />
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete channel ${deleteTarget?.name ?? ''}?`}
        description="Removes this notification channel and stops dispatching alerts to it."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteChannel.mutate(deleteTarget.id);
            toast.push('Channel Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
