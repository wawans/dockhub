import { S3_PRESETS, S3_PRESET_DEFAULTS } from '@/api/presets';
import {
  useCreateS3Destination,
  useDeleteS3Destination,
  useS3Destinations,
  useTestS3Destination,
  useTestS3DestinationConfig,
  useUpdateS3Destination,
} from '@/api/queries';
import type { S3DestinationItem, S3PresetId } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { ProviderPresetPicker } from '@/components/patterns/ProviderPresetPicker';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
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
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';

function getPresetName(id: S3PresetId): string {
  return S3_PRESETS.find((p) => p.id === id)?.name ?? id.toUpperCase();
}

function generateStrongPassphrase(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%_-';
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function S3DestinationsTab() {
  const toast = useToast();
  const { data: destinations = [] } = useS3Destinations();
  const createDestination = useCreateS3Destination();
  const updateDestination = useUpdateS3Destination();
  const deleteDestination = useDeleteS3Destination();
  const testDestination = useTestS3Destination();
  const testDestinationConfig = useTestS3DestinationConfig();

  const [searchQuery, setSearchQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | S3PresetId>('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<S3DestinationItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<S3DestinationItem | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [preset, setPreset] = useState<S3PresetId>('r2');
  const [name, setName] = useState('');
  const [endpointUrl, setEndpointUrl] = useState(S3_PRESET_DEFAULTS.r2.endpoint);
  const [region, setRegion] = useState(S3_PRESET_DEFAULTS.r2.region);
  const [bucket, setBucket] = useState(S3_PRESET_DEFAULTS.r2.bucket);
  const [prefix, setPrefix] = useState(S3_PRESET_DEFAULTS.r2.prefix);
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [encryptionPassphrase, setEncryptionPassphrase] = useState('');
  const [pathStyle, setPathStyle] = useState(S3_PRESET_DEFAULTS.r2.pathStyle);
  const [isDefault, setIsDefault] = useState(false);

  const statusOptions = useMemo(
    () => Array.from(new Set(destinations.map((d) => d.status))),
    [destinations],
  );

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return destinations.filter((d) => {
      if (providerFilter !== 'all' && d.providerPreset !== providerFilter) return false;
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (q) {
        const hay =
          `${d.name} ${getPresetName(d.providerPreset)} ${d.bucket} ${d.endpointUrl} ${d.region} ${d.prefix}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [destinations, searchQuery, providerFilter, statusFilter]);

  const applyPreset = (presetId: S3PresetId) => {
    setPreset(presetId);
    const defaults = S3_PRESET_DEFAULTS[presetId];
    if (!editing) {
      setName(getPresetName(presetId));
    }
    setEndpointUrl(defaults.endpoint);
    setRegion(defaults.region);
    setBucket(defaults.bucket);
    setPrefix(defaults.prefix);
    setPathStyle(defaults.pathStyle);
  };

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setProbeResult(null);
    setPreset('r2');
    setName('Cloudflare R2');
    setEndpointUrl(S3_PRESET_DEFAULTS.r2.endpoint);
    setRegion(S3_PRESET_DEFAULTS.r2.region);
    setBucket(S3_PRESET_DEFAULTS.r2.bucket);
    setPrefix(S3_PRESET_DEFAULTS.r2.prefix);
    setAccessKey('');
    setSecretKey('');
    setEncryptionPassphrase('');
    setPathStyle(S3_PRESET_DEFAULTS.r2.pathStyle);
    setIsDefault(destinations.length === 0);
    setModalOpen(true);
  };

  const openEdit = (dest: S3DestinationItem) => {
    setEditing(dest);
    setFormError(null);
    setProbeResult(null);
    setPreset(dest.providerPreset);
    setName(dest.name);
    setEndpointUrl(dest.endpointUrl);
    setRegion(dest.region);
    setBucket(dest.bucket);
    setPrefix(dest.prefix);
    setAccessKey('');
    setSecretKey('');
    setEncryptionPassphrase('');
    setPathStyle(dest.pathStyle);
    setIsDefault(dest.isDefault);
    setModalOpen(true);
  };

  const handleTestModalConnection = () => {
    setFormError(null);
    setProbeResult(null);
    if (!endpointUrl.trim() || !bucket.trim()) {
      setFormError('Endpoint URL and bucket name are required to test connection.');
      return;
    }
    if (!editing && (!accessKey.trim() || !secretKey.trim())) {
      setFormError('Access Key ID and Secret Access Key are required to test connection.');
      return;
    }

    testDestinationConfig.mutate(
      {
        destinationId: editing?.id,
        endpointUrl: endpointUrl.trim(),
        region: region.trim() || 'auto',
        bucket: bucket.trim(),
        pathStyle,
        accessKey: accessKey.trim() || undefined,
        secretKey: secretKey.trim() || undefined,
      },
      {
        onSuccess: (res) => {
          setProbeResult({ ok: res.ok, message: res.message });
          toast.push(
            res.ok ? 'Connection Verified' : 'Connection Failed',
            res.message,
            res.ok ? 'success' : 'error',
          );
        },
        onError: (err) => {
          const msg = err instanceof Error ? err.message : 'Unable to probe S3 endpoint.';
          setProbeResult({ ok: false, message: msg });
          toast.push('Connection Failed', msg, 'error');
        },
      },
    );
  };

  const handleSave = () => {
    if (!name.trim() || !endpointUrl.trim() || !bucket.trim()) {
      setFormError('Destination name, endpoint URL, and bucket name are required.');
      return;
    }
    if (!editing && (!accessKey.trim() || !secretKey.trim())) {
      setFormError('Access Key ID and Secret Access Key are required when creating a destination.');
      return;
    }
    setFormError(null);

    if (editing) {
      updateDestination.mutate(
        {
          id: editing.id,
          input: {
            name: name.trim(),
            providerPreset: preset,
            endpointUrl: endpointUrl.trim(),
            region: region.trim() || 'auto',
            bucket: bucket.trim(),
            prefix: prefix.trim(),
            pathStyle,
            accessKey: accessKey.trim() || undefined,
            secretKey: secretKey.trim() || undefined,
            encryptionPassphrase: encryptionPassphrase.trim() || undefined,
            isDefault,
          },
        },
        {
          onSuccess: (updated) => {
            toast.push(
              'Destination Updated',
              `${updated.name} credentials saved securely and encrypted at rest.`,
            );
            setModalOpen(false);
            setEditing(null);
          },
        },
      );
      return;
    }

    createDestination.mutate(
      {
        name: name.trim(),
        providerPreset: preset,
        endpointUrl: endpointUrl.trim(),
        region: region.trim() || 'auto',
        bucket: bucket.trim(),
        prefix: prefix.trim(),
        pathStyle,
        accessKey: accessKey.trim(),
        secretKey: secretKey.trim(),
        encryptionPassphrase: encryptionPassphrase.trim() || undefined,
        isDefault,
      },
      {
        onSuccess: (created) => {
          toast.push(
            'S3 Destination Added',
            `${created.name} credentials saved securely and encrypted at rest.`,
          );
          setModalOpen(false);
        },
      },
    );
  };

  const columns: ColumnDef<S3DestinationItem>[] = [
    {
      key: 'name',
      header: 'Destination',
      sortValue: (d) => d.name,
      cell: (d) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-foreground">{d.name}</span>
            {d.isDefault && (
              <Badge variant="default" className="text-[10px]">
                Default
              </Badge>
            )}
          </div>
          <span
            className="block max-w-[240px] truncate font-mono text-[11px] text-muted-foreground"
            title={d.endpointUrl}
          >
            {d.endpointUrl}
          </span>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Provider',
      sortValue: (d) => getPresetName(d.providerPreset),
      cell: (d) => <Badge variant="secondary">{getPresetName(d.providerPreset)}</Badge>,
    },
    {
      key: 'bucket',
      header: 'Bucket / Region',
      sortValue: (d) => `${d.bucket} ${d.region}`,
      cell: (d) => (
        <div className="flex flex-col gap-0.5 font-mono text-xs">
          <span className="text-foreground">
            {d.bucket}
            {d.prefix ? `/${d.prefix.replace(/^\/+/, '')}` : ''}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {d.region} · {d.pathStyle ? 'Path-style' : 'Virtual-host'}
          </span>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <KeyRound className="size-3" />
            {d.hasEncryptionPassphrase ? 'Volume encryption ready' : 'No volume passphrase'}
          </span>
        </div>
      ),
    },
    {
      key: 'policies',
      header: 'Policies',
      hideBelowXl: true,
      sortValue: (d) => d.usedByPoliciesCount,
      cell: (d) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {d.usedByPoliciesCount} active
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortValue: (d) => d.status,
      cell: (d) => (
        <div className="flex flex-col gap-0.5">
          <StatusBadge status={d.status} />
          <span className="font-mono text-[11px] text-muted-foreground">{d.lastTestedAt}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={testDestination.isPending}
            onClick={() =>
              testDestination.mutate(d.id, {
                onSuccess: (res) =>
                  toast.push(
                    res.ok ? 'Connection Verified' : 'Connection Failed',
                    res.message,
                    res.ok ? 'success' : 'error',
                  ),
                onError: (err) =>
                  toast.push(
                    'Connection Failed',
                    err instanceof Error ? err.message : 'Unable to probe S3 destination.',
                    'error',
                  ),
              })
            }
          >
            <CheckCircle2 data-icon="inline-start" className="size-3.5" />
            Test
          </Button>
          <Button size="sm" variant="outline" onClick={() => openEdit(d)}>
            <Pencil data-icon="inline-start" className="size-3.5" />
            Edit
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={d.usedByPoliciesCount > 0}
            title={
              d.usedByPoliciesCount > 0
                ? 'Remove this destination from active backup policies before deleting'
                : 'Delete destination'
            }
            aria-label="Delete destination"
            onClick={() => setDeleteTarget(d)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const hasFilters =
    searchQuery.trim() !== '' || providerFilter !== 'all' || statusFilter !== 'all';

  return (
    <>
      <ResponsiveDataTable
        title="Global S3 Destinations"
        headerAction={
          <Button size="sm" variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" className="size-3.5" />
            Add S3 Destination
          </Button>
        }
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search destination name, bucket, endpoint, or region..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <Select
              value={providerFilter}
              onValueChange={(v) => setProviderFilter(v as 'all' | S3PresetId)}
            >
              <SelectTrigger
                size="sm"
                aria-label="Filter by Provider"
                className="w-full sm:w-[165px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Providers</SelectItem>
                  {S3_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger
                size="sm"
                aria-label="Filter by Status"
                className="w-full capitalize sm:w-[140px]"
              >
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {statusOptions.map((st) => (
                    <SelectItem key={st} value={st} className="capitalize">
                      {st}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            {hasFilters && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearchQuery('');
                  setProviderFilter('all');
                  setStatusFilter('all');
                }}
              >
                Reset
              </Button>
            )}
          </div>
        }
        rows={rows}
        rowKey={(d) => d.id}
        columns={columns}
        defaultSort={{ key: 'name', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<Cloud className="size-5" />}
            title="No S3 destinations match your filters"
            description="Add an S3-compatible bucket (R2, Backblaze B2, OCI, AWS, MinIO, or Custom) to store backups."
          />
        }
        renderMobileCard={(d) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-medium">{d.name}</span>
                  {d.isDefault && (
                    <Badge variant="default" className="text-[10px]">
                      Default
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-xs text-muted-foreground">
                  {getPresetName(d.providerPreset)} · {d.bucket} ({d.region})
                </span>
              </div>
              <StatusBadge status={d.status} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Button
                size="sm"
                variant="outline"
                disabled={testDestination.isPending}
                onClick={() =>
                  testDestination.mutate(d.id, {
                    onSuccess: (res) =>
                      toast.push(
                        res.ok ? 'Connection Verified' : 'Connection Failed',
                        res.message,
                        res.ok ? 'success' : 'error',
                      ),
                    onError: (err) =>
                      toast.push(
                        'Connection Failed',
                        err instanceof Error ? err.message : 'Unable to probe S3 destination.',
                        'error',
                      ),
                  })
                }
              >
                Test
              </Button>
              <Button size="sm" variant="outline" onClick={() => openEdit(d)}>
                Edit
              </Button>
              {d.usedByPoliciesCount === 0 && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(d)}>
                  Delete
                </Button>
              )}
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit S3 Destination — ${editing.name}` : 'Add Global S3 Destination'}
        description="Choose a provider preset to pre-fill endpoint, region, and path-style defaults. All fields below remain fully editable."
        onClose={() => setModalOpen(false)}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={testDestinationConfig.isPending}
              onClick={handleTestModalConnection}
            >
              {testDestinationConfig.isPending ? 'Testing...' : 'Test Connection'}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="default" onClick={handleSave}>
                {editing ? 'Save Changes' : 'Create Destination'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <ProviderPresetPicker items={S3_PRESETS} value={preset} onChange={applyPreset} />

          <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="s3-name">Destination Name</FieldLabel>
              <Input
                id="s3-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Primary Offsite S3"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s3-endpoint">Endpoint URL</FieldLabel>
              <Input
                id="s3-endpoint"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://s3.example.com"
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s3-region">Region</FieldLabel>
              <Input
                id="s3-region"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="auto or us-east-1"
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s3-bucket">Bucket Name</FieldLabel>
              <Input
                id="s3-bucket"
                value={bucket}
                onChange={(e) => setBucket(e.target.value)}
                placeholder="dockhub-backups"
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s3-prefix">Path Prefix / Folder</FieldLabel>
              <Input
                id="s3-prefix"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="prod/"
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s3-access">Access Key ID</FieldLabel>
              <Input
                id="s3-access"
                value={accessKey}
                onChange={(e) => setAccessKey(e.target.value)}
                placeholder={editing ? 'Leave blank to keep existing key' : 'AKIA...'}
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s3-secret">Secret Access Key</FieldLabel>
              <PasswordInput
                id="s3-secret"
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value)}
                placeholder={editing ? 'Leave blank to keep existing secret' : '••••••••••••'}
                className="font-mono text-xs"
              />
            </Field>
            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="s3-passphrase">Volume Backup Encryption Passphrase</FieldLabel>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setEncryptionPassphrase(generateStrongPassphrase())}
                >
                  <Sparkles data-icon="inline-start" className="size-3" />
                  Generate
                </Button>
              </div>
              <PasswordInput
                id="s3-passphrase"
                value={encryptionPassphrase}
                onChange={(e) => setEncryptionPassphrase(e.target.value)}
                placeholder={
                  editing
                    ? editing.hasEncryptionPassphrase
                      ? 'Configured — leave blank to keep existing'
                      : 'Not set — required for volume backups'
                    : 'Required for encrypted volume backups'
                }
                className="font-mono text-xs"
              />
              <FieldDescription>
                {editing?.hasEncryptionPassphrase
                  ? 'A passphrase is already stored encrypted at rest. Store a copy safely for disaster recovery.'
                  : 'Required when attaching this destination to Docker Volume backup policies.'}
              </FieldDescription>
            </Field>

            <Field
              orientation="horizontal"
              className="rounded-lg border border-border p-3 sm:col-span-2"
            >
              <FieldContent>
                <FieldLabel htmlFor="s3-path-style">Use Path-Style URLs</FieldLabel>
                <FieldDescription>
                  Required for MinIO, Oracle Cloud, and many self-hosted S3-compatible servers.
                </FieldDescription>
              </FieldContent>
              <Switch id="s3-path-style" checked={pathStyle} onCheckedChange={setPathStyle} />
            </Field>

            <Field
              orientation="horizontal"
              className="rounded-lg border border-border p-3 sm:col-span-2"
            >
              <FieldContent>
                <FieldLabel htmlFor="s3-default">Set as Default Destination</FieldLabel>
                <FieldDescription>
                  Pre-selected automatically when creating new backup policies.
                </FieldDescription>
              </FieldContent>
              <Switch id="s3-default" checked={isDefault} onCheckedChange={setIsDefault} />
            </Field>
          </FieldGroup>

          {probeResult && (
            <Alert variant={probeResult.ok ? 'default' : 'destructive'}>
              {probeResult.ok ? <CheckCircle2 className="text-status-success" /> : <AlertCircle />}
              <AlertTitle className="text-xs">
                {probeResult.ok ? 'Connection Verified' : 'Connection Failed'}
              </AlertTitle>
              <AlertDescription className="text-xs">{probeResult.message}</AlertDescription>
            </Alert>
          )}

          {formError && <FieldError>{formError}</FieldError>}
        </div>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete destination ${deleteTarget?.name ?? ''}?`}
        description="Removes this S3 storage destination from Dockhub. Existing backup files inside your S3 bucket are not deleted."
        confirmPhrase={deleteTarget?.name ?? ''}
        confirmLabel="Delete Destination"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteDestination.mutate(deleteTarget.id);
            toast.push('Destination Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
