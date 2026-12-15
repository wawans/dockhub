import {
  useCreateTraefikMiddleware,
  useDeleteTraefikMiddleware,
  useTraefikMiddlewares,
  useUpdateTraefikMiddleware,
} from '@/api/queries';
import type {
  TraefikMiddlewareItem,
  TraefikMiddlewareSource,
  TraefikMiddlewareType,
} from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { EmptyState } from '@/components/patterns/States';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { MIDDLEWARE_TYPE_LABELS } from '@/features/ingress/traefikPresets';
import { FileCode2, Layers, Lock, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

interface MiddlewaresTabProps {
  onOpenCustomYaml: () => void;
}

const DEFAULT_CONFIG_BY_TYPE: Record<TraefikMiddlewareType, Record<string, string>> = {
  redirect_https: { scheme: 'https', permanent: 'true' },
  rate_limit: { average: '120', burst: '60', period: '1m' },
  max_body: { maxRequestBodyMb: '50' },
  ip_allowlist: { sourceRange: '100.64.0.0/10, 203.0.113.0/24' },
  basic_auth: { realm: 'Dockhub Protected', users: 'admin:change-me-strong-pass' },
  headers_cors: {
    allowOrigins: 'https://app.example.com',
    allowMethods: 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    stsSeconds: '31536000',
  },
  strip_prefix: { prefixes: '/api/v1' },
};

export function MiddlewaresTab({ onOpenCustomYaml }: MiddlewaresTabProps) {
  const toast = useToast();
  const { data: middlewares = [] } = useTraefikMiddlewares();
  const createMw = useCreateTraefikMiddleware();
  const updateMw = useUpdateTraefikMiddleware();
  const deleteMw = useDeleteTraefikMiddleware();

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | TraefikMiddlewareSource>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | TraefikMiddlewareType>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TraefikMiddlewareItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TraefikMiddlewareItem | null>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<TraefikMiddlewareType>('rate_limit');
  const [config, setConfig] = useState<Record<string, string>>(DEFAULT_CONFIG_BY_TYPE.rate_limit);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return middlewares.filter((m) => {
      if (sourceFilter !== 'all' && m.source !== sourceFilter) return false;
      if (typeFilter !== 'all' && (m.source === 'custom_file' || m.type !== typeFilter)) {
        return false;
      }
      if (q) {
        const hay =
          `${m.name} ${m.traefikRef} ${m.customDirective ?? ''} ${MIDDLEWARE_TYPE_LABELS[m.type]} ${m.configSummary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [middlewares, searchQuery, sourceFilter, typeFilter]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setType('rate_limit');
    setConfig({ ...DEFAULT_CONFIG_BY_TYPE.rate_limit });
    setModalOpen(true);
  };

  const openEdit = (item: TraefikMiddlewareItem) => {
    setEditing(item);
    setName(item.name);
    setType(item.type);
    setConfig({ ...item.config });
    setModalOpen(true);
  };

  const handleTypeChange = (next: TraefikMiddlewareType) => {
    setType(next);
    if (!editing) {
      setConfig({ ...DEFAULT_CONFIG_BY_TYPE[next] });
    }
  };

  const setField = (key: string, value: string) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    if (!name.trim()) return;
    if (editing) {
      updateMw.mutate(
        { id: editing.id, input: { name, type, config } },
        {
          onSuccess: (updated) => {
            toast.push(
              'Middleware Updated',
              `${updated.name} synced immediately to attached domains.`,
            );
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createMw.mutate(
      { name, type, config },
      {
        onSuccess: (created) => {
          toast.push(
            'Middleware Created',
            `${created.name} is now available in Domain traffic rules.`,
          );
          setModalOpen(false);
        },
      },
    );
  };

  const columns: ColumnDef<TraefikMiddlewareItem>[] = [
    {
      key: 'name',
      header: 'Middleware Name',
      sortValue: (m) => m.name,
      cell: (m) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-medium text-brand">{m.traefikRef}</span>
            {m.isSystem && (
              <Badge variant="secondary" className="text-[10px]">
                <Lock className="mr-1 size-2.5" />
                System
              </Badge>
            )}
            {m.source === 'custom_file' && (
              <Badge variant="outline" className="font-mono text-[10px]">
                <FileCode2 className="mr-1 size-2.5" />
                custom.yml
              </Badge>
            )}
          </div>
          {m.source === 'custom_file' && (
            <span className="text-[11px] text-muted-foreground">
              Auto-discovered from Traefik custom.yml
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Rule Type',
      sortValue: (m) =>
        m.source === 'custom_file'
          ? `custom.yml (${m.customDirective ?? 'custom'})`
          : MIDDLEWARE_TYPE_LABELS[m.type],
      cell: (m) => (
        <Badge variant="outline" className="text-[11px]">
          {m.source === 'custom_file'
            ? `Custom (${m.customDirective ?? 'yaml'})`
            : MIDDLEWARE_TYPE_LABELS[m.type]}
        </Badge>
      ),
    },
    {
      key: 'summary',
      header: 'Configuration',
      sortValue: (m) => m.configSummary,
      cell: (m) => (
        <span className="font-mono text-xs text-muted-foreground">{m.configSummary}</span>
      ),
    },
    {
      key: 'usage',
      header: 'Attached Domains',
      hideBelowXl: true,
      sortValue: (m) => m.usedByCount,
      cell: (m) => (
        <Badge variant="secondary" className="font-mono text-[11px]">
          {m.usedByCount}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (m) =>
        m.source === 'custom_file' ? (
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={onOpenCustomYaml}>
              <FileCode2 data-icon="inline-start" className="size-3.5" />
              <span>Edit in custom.yml</span>
            </Button>
            <Button
              size="icon-sm"
              variant="destructive"
              disabled
              title="Remove inside Traefik Config → custom.yml"
              aria-label="Remove inside custom.yml"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => openEdit(m)}>
              <Pencil data-icon="inline-start" className="size-3.5" />
              <span>Edit</span>
            </Button>
            <Button
              size="icon-sm"
              variant="destructive"
              disabled={m.isSystem}
              title={m.isSystem ? 'System preset cannot be deleted' : 'Delete middleware'}
              aria-label="Delete middleware"
              onClick={() => setDeleteTarget(m)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ),
    },
  ];

  return (
    <>
      <ResponsiveDataTable
        title="Reusable Traffic Middlewares"
        headerAction={
          <Button size="sm" variant="default" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>New Middleware</span>
          </Button>
        }
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:min-w-[220px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search middleware name or settings..."
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Select
              value={sourceFilter}
              onValueChange={(v) => setSourceFilter(v as 'all' | TraefikMiddlewareSource)}
            >
              <SelectTrigger size="sm" className="w-full sm:w-[175px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Sources</SelectItem>
                  <SelectItem value="managed">Managed Rules</SelectItem>
                  <SelectItem value="custom_file">custom.yml (@file)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Select
              value={typeFilter}
              onValueChange={(v) => setTypeFilter(v as 'all' | TraefikMiddlewareType)}
            >
              <SelectTrigger size="sm" className="w-full sm:w-[200px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All Rule Types</SelectItem>
                  {(Object.keys(MIDDLEWARE_TYPE_LABELS) as TraefikMiddlewareType[]).map((k) => (
                    <SelectItem key={k} value={k}>
                      {MIDDLEWARE_TYPE_LABELS[k]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        }
        rows={filtered}
        rowKey={(m) => m.id}
        columns={columns}
        defaultSort={{ key: 'name', dir: 'asc' }}
        emptyState={
          <EmptyState
            icon={<Layers className="size-5" />}
            title="No middlewares found"
            description="Create reusable rate limits, IP allowlists, body size limits, or auth middlewares to attach across your domains."
            action={
              <Button size="sm" variant="default" onClick={openCreate}>
                <Plus data-icon="inline-start" />
                <span>New Middleware</span>
              </Button>
            }
          />
        }
        renderMobileCard={(m) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-medium text-brand">{m.traefikRef}</span>
              <Badge variant="outline" className="text-[10px]">
                {m.source === 'custom_file' ? 'custom.yml' : MIDDLEWARE_TYPE_LABELS[m.type]}
              </Badge>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">{m.configSummary}</span>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-muted-foreground">
                Used by {m.usedByCount} domain(s)
              </span>
              <div className="flex items-center gap-1.5">
                {m.source === 'custom_file' ? (
                  <Button size="sm" variant="outline" onClick={onOpenCustomYaml}>
                    Edit in custom.yml
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="outline" onClick={() => openEdit(m)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={m.isSystem}
                      onClick={() => setDeleteTarget(m)}
                    >
                      Delete
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        size="lg"
        title={editing ? `Edit Middleware — ${editing.name}` : 'Create Reusable Middleware'}
        description="Configure custom traffic protection parameters. Changes sync automatically with zero downtime."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" disabled={!name.trim()} onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create Middleware'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="mw-name">Middleware Name</FieldLabel>
              <Input
                id="mw-name"
                value={name}
                disabled={Boolean(editing?.isSystem)}
                onChange={(e) => setName(e.target.value)}
                placeholder="rate-limit-strict"
                className="font-mono"
              />
              <FieldDescription>Lowercase letters, numbers, and hyphens only.</FieldDescription>
            </Field>

            <Field>
              <FieldLabel>Middleware Type</FieldLabel>
              <Select
                value={type}
                disabled={Boolean(editing?.isSystem)}
                onValueChange={(v) => handleTypeChange(v as TraefikMiddlewareType)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {(Object.keys(MIDDLEWARE_TYPE_LABELS) as TraefikMiddlewareType[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {MIDDLEWARE_TYPE_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {type === 'rate_limit' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="mw-avg">Average Requests</FieldLabel>
                <Input
                  id="mw-avg"
                  type="number"
                  min={1}
                  value={config.average ?? '120'}
                  onChange={(e) => setField('average', e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="mw-burst">Burst Allowance</FieldLabel>
                <Input
                  id="mw-burst"
                  type="number"
                  min={1}
                  value={config.burst ?? '60'}
                  onChange={(e) => setField('burst', e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="mw-period">Time Period</FieldLabel>
                <Input
                  id="mw-period"
                  value={config.period ?? '1m'}
                  onChange={(e) => setField('period', e.target.value)}
                  placeholder="1m or 1s"
                  className="font-mono"
                />
              </Field>
            </div>
          )}

          {type === 'max_body' && (
            <Field>
              <FieldLabel htmlFor="mw-body-mb">Max Request Body Size (MB)</FieldLabel>
              <Input
                id="mw-body-mb"
                type="number"
                min={1}
                value={config.maxRequestBodyMb ?? '50'}
                onChange={(e) => setField('maxRequestBodyMb', e.target.value)}
                className="font-mono"
              />
              <FieldDescription>
                Requests larger than this limit will be rejected with HTTP 413.
              </FieldDescription>
            </Field>
          )}

          {type === 'ip_allowlist' && (
            <Field>
              <FieldLabel htmlFor="mw-cidrs">Allowed IP Addresses / CIDR Ranges</FieldLabel>
              <Textarea
                id="mw-cidrs"
                rows={3}
                value={config.sourceRange ?? ''}
                onChange={(e) => setField('sourceRange', e.target.value)}
                placeholder="100.64.0.0/10, 203.0.113.0/24"
                className="font-mono text-xs"
              />
              <FieldDescription>Comma-separated IPv4/IPv6 CIDR blocks.</FieldDescription>
            </Field>
          )}

          {type === 'basic_auth' && (
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="mw-realm">Authentication Realm</FieldLabel>
                <Input
                  id="mw-realm"
                  value={config.realm ?? 'Dockhub Protected'}
                  onChange={(e) => setField('realm', e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="mw-users">Credentials (username:password per line)</FieldLabel>
                <Textarea
                  id="mw-users"
                  rows={3}
                  value={config.users ?? ''}
                  onChange={(e) => setField('users', e.target.value)}
                  placeholder="ops:strong-password-here"
                  className="font-mono text-xs"
                />
                <FieldDescription>
                  Passwords are hashed automatically before syncing to Traefik.
                </FieldDescription>
              </Field>
            </div>
          )}

          {type === 'headers_cors' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="mw-origins">Allowed Origins</FieldLabel>
                <Input
                  id="mw-origins"
                  value={config.allowOrigins ?? '*'}
                  onChange={(e) => setField('allowOrigins', e.target.value)}
                  placeholder="https://app.example.com"
                  className="font-mono text-xs"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="mw-sts">HSTS Max-Age (Seconds)</FieldLabel>
                <Input
                  id="mw-sts"
                  type="number"
                  min={0}
                  value={config.stsSeconds ?? '31536000'}
                  onChange={(e) => setField('stsSeconds', e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="mw-methods">Allowed HTTP Methods</FieldLabel>
                <Input
                  id="mw-methods"
                  value={config.allowMethods ?? 'GET,POST,PUT,PATCH,DELETE,OPTIONS'}
                  onChange={(e) => setField('allowMethods', e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
            </div>
          )}

          {type === 'strip_prefix' && (
            <Field>
              <FieldLabel htmlFor="mw-prefixes">Path Prefixes to Strip</FieldLabel>
              <Input
                id="mw-prefixes"
                value={config.prefixes ?? '/api'}
                onChange={(e) => setField('prefixes', e.target.value)}
                placeholder="/api, /v1"
                className="font-mono"
              />
              <FieldDescription>
                Comma-separated path prefixes removed before proxying.
              </FieldDescription>
            </Field>
          )}

          {type === 'redirect_https' && (
            <Field>
              <FieldLabel htmlFor="mw-scheme">Target Scheme</FieldLabel>
              <Input
                id="mw-scheme"
                value={config.scheme ?? 'https'}
                disabled
                className="font-mono"
              />
              <FieldDescription>
                Permanently redirects incoming HTTP traffic to HTTPS (HTTP 301).
              </FieldDescription>
            </Field>
          )}
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete middleware ${deleteTarget?.name ?? ''}?`}
        description="This middleware will be detached from all domains that currently reference it."
        confirmPhrase={deleteTarget?.name ?? ''}
        confirmLabel="Delete Middleware"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteMw.mutate(deleteTarget.id);
            toast.push('Middleware Deleted', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
