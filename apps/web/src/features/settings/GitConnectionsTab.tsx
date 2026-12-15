import {
  queryKeys,
  useCreateGitConnection,
  useDeleteGitConnection,
  useGitConnections,
  useInitiateGithubManifest,
  useSyncGitConnection,
  useUpdateGitConnection,
} from '@/api/queries';
import type { GitConnectionItem, GitHubManifestPayload } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  GitBranch,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

function submitGithubManifestForm(manifest: GitHubManifestPayload) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = manifest.actionUrl;
  form.style.display = 'none';

  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'manifest';
  input.value = manifest.manifestJson;

  form.appendChild(input);
  document.body.appendChild(form);
  form.submit();
}

function statusBadgeLabel(status: GitConnectionItem['status']): string {
  switch (status) {
    case 'pending_registration':
      return 'Pending Setup';
    case 'pending_install':
      return 'Pending Install';
    case 'connected':
      return 'Connected';
    case 'error':
      return 'Error';
    default:
      return status.replaceAll('_', ' ');
  }
}

export function GitConnectionsTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: gitConnections = [] } = useGitConnections();
  const createGit = useCreateGitConnection();
  const initiateManifest = useInitiateGithubManifest();
  const syncGit = useSyncGitConnection();
  const updateGit = useUpdateGitConnection();
  const deleteGit = useDeleteGitConnection();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GitConnectionItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GitConnectionItem | null>(null);

  const [name, setName] = useState('');
  const [provider, setProvider] = useState<'github_app' | 'ssh_key'>('github_app');
  const [accountType, setAccountType] = useState<'personal' | 'organization'>('personal');
  const [accountOrHost, setAccountOrHost] = useState('');

  const [redirectingToGithub, setRedirectingToGithub] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [callbackError, setCallbackError] = useState<string | null>(null);
  const [createdSshKey, setCreatedSshKey] = useState<GitConnectionItem | null>(null);
  const [activeActionId, setActiveActionId] = useState<string | null>(null);

  const callbackHandledRef = useRef(false);

  useEffect(() => {
    if (callbackHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const githubStatus = params.get('github_status');
    const githubError = params.get('github_error');
    if (!githubStatus) return;

    callbackHandledRef.current = true;

    if (githubStatus === 'connected') {
      toast.push(
        'GitHub App Connected',
        'Your GitHub App is installed and ready to import repositories.',
      );
      void qc.invalidateQueries({ queryKey: queryKeys.gitConnections });
      void qc.invalidateQueries({ queryKey: ['git-repositories'] });
    } else if (githubStatus === 'registered') {
      toast.push(
        'GitHub App Registered',
        'Finish installing the App on GitHub to select repositories.',
      );
      void qc.invalidateQueries({ queryKey: queryKeys.gitConnections });
    } else if (githubStatus === 'error') {
      const msg = githubError?.trim() || 'Could not complete GitHub App registration.';
      setCallbackError(msg);
      toast.push('GitHub Setup Error', msg);
      void qc.invalidateQueries({ queryKey: queryKeys.gitConnections });
    }

    params.delete('github_status');
    params.delete('github_error');
    params.delete('connection');
    params.set('tab', 'git');
    const qs = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  }, [qc, toast]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setProvider('github_app');
    setAccountType('personal');
    setAccountOrHost('');
    setModalError(null);
    setRedirectingToGithub(false);
    setModalOpen(true);
  };

  const openEdit = (conn: GitConnectionItem) => {
    setEditing(conn);
    setName(conn.name);
    setProvider(conn.provider);
    setAccountType(conn.isOrg ? 'organization' : 'personal');
    setAccountOrHost(conn.accountOrHost);
    setModalError(null);
    setRedirectingToGithub(false);
    setModalOpen(true);
  };

  const isOrg = provider === 'github_app' && accountType === 'organization';
  const canSubmit = Boolean(
    name.trim() && (editing || provider === 'ssh_key' || isOrg ? accountOrHost.trim() : true),
  );

  const handleSave = () => {
    if (!name.trim()) return;
    setModalError(null);

    if (editing) {
      const hostValue = accountOrHost.trim() || editing.accountOrHost || 'github.com';
      updateGit.mutate(
        { id: editing.id, input: { name: name.trim(), accountOrHost: hostValue } },
        {
          onSuccess: () => {
            toast.push('Git Connection Updated', name.trim());
            setModalOpen(false);
          },
          onError: (err) => {
            setModalError((err as Error).message || 'Failed to update Git connection.');
          },
        },
      );
      return;
    }

    if (provider === 'ssh_key') {
      if (!accountOrHost.trim()) return;
      createGit.mutate(
        { name: name.trim(), provider: 'ssh_key', accountOrHost: accountOrHost.trim() },
        {
          onSuccess: (created) => {
            toast.push('SSH Deploy Key Generated', created.name);
            setModalOpen(false);
            setCreatedSshKey(created);
          },
          onError: (err) => {
            setModalError((err as Error).message || 'Failed to generate SSH deploy key.');
          },
        },
      );
      return;
    }

    if (isOrg && !accountOrHost.trim()) {
      setModalError('Organization handle is required for a GitHub Organization connection.');
      return;
    }

    setRedirectingToGithub(true);
    createGit.mutate(
      {
        name: name.trim(),
        provider: 'github_app',
        accountOrHost: isOrg ? accountOrHost.trim() : '',
        isOrg,
      },
      {
        onSuccess: (created) => {
          if (created.githubManifest?.actionUrl && created.githubManifest?.manifestJson) {
            submitGithubManifestForm(created.githubManifest);
            return;
          }
          setRedirectingToGithub(false);
          toast.push('Git Connection Added', created.name);
          setModalOpen(false);
        },
        onError: (err) => {
          setRedirectingToGithub(false);
          setModalError((err as Error).message || 'Failed to prepare GitHub App manifest.');
        },
      },
    );
  };

  const handleRegisterExisting = (conn: GitConnectionItem) => {
    setActiveActionId(conn.id);
    initiateManifest.mutate(conn.id, {
      onSuccess: (updated) => {
        if (updated.githubManifest?.actionUrl && updated.githubManifest?.manifestJson) {
          toast.push('Redirecting to GitHub', `Opening GitHub App setup for ${conn.name}...`);
          submitGithubManifestForm(updated.githubManifest);
          return;
        }
        setActiveActionId(null);
        toast.push('Manifest Unavailable', 'Could not generate GitHub App manifest payload.');
      },
      onError: (err) => {
        setActiveActionId(null);
        toast.push('Registration Failed', (err as Error).message || 'Could not initiate setup.');
      },
    });
  };

  const handleSync = (conn: GitConnectionItem) => {
    setActiveActionId(conn.id);
    syncGit.mutate(conn.id, {
      onSuccess: (res) => {
        setActiveActionId(null);
        if (res.connection.status === 'connected') {
          toast.push(
            'GitHub App Synced',
            `${res.repositoriesCount} ${res.repositoriesCount === 1 ? 'repository' : 'repositories'} accessible.`,
          );
        } else {
          toast.push(
            'GitHub Status Updated',
            res.connection.lastError ?? statusBadgeLabel(res.connection.status),
          );
        }
      },
      onError: (err) => {
        setActiveActionId(null);
        toast.push('Sync Failed', (err as Error).message || 'Could not sync with GitHub.');
      },
    });
  };

  const handleCopyKey = (key: string) => {
    void navigator.clipboard?.writeText(key);
    toast.push('Public Key Copied', 'Paste into your Git repository Deploy Keys settings.');
  };

  const renderContextualActions = (c: GitConnectionItem) => {
    if (c.provider !== 'github_app') return null;

    const isBusy = activeActionId === c.id && (initiateManifest.isPending || syncGit.isPending);

    if (c.status === 'pending_registration' || (c.status === 'error' && !c.appId)) {
      return (
        <Button
          size="sm"
          variant="default"
          disabled={isBusy}
          onClick={() => handleRegisterExisting(c)}
        >
          {isBusy ? (
            <Loader2 className="animate-spin" data-icon="inline-start" />
          ) : (
            <ExternalLink data-icon="inline-start" />
          )}
          <span>Register on GitHub</span>
        </Button>
      );
    }

    if (c.status === 'pending_install' || (c.status === 'error' && !c.installationId)) {
      return (
        <>
          {c.installUrl && (
            <Button asChild size="sm" variant="default">
              <a href={c.installUrl} target="_blank" rel="noreferrer">
                <span>Install on GitHub</span>
                <ExternalLink data-icon="inline-end" />
              </a>
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={isBusy} onClick={() => handleSync(c)}>
            <RefreshCw className={isBusy ? 'animate-spin' : undefined} data-icon="inline-start" />
            <span>Sync</span>
          </Button>
        </>
      );
    }

    return (
      <>
        {c.installUrl && (
          <Button asChild size="sm" variant="outline">
            <a href={c.installUrl} target="_blank" rel="noreferrer">
              <span>Configure Repos</span>
              <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={isBusy} onClick={() => handleSync(c)}>
          <RefreshCw className={isBusy ? 'animate-spin' : undefined} data-icon="inline-start" />
          <span>Sync</span>
        </Button>
      </>
    );
  };

  const columns: ColumnDef<GitConnectionItem>[] = [
    {
      key: 'name',
      header: 'Connection',
      cell: (c) => (
        <div className="flex items-start gap-2.5">
          {c.provider === 'github_app' ? (
            <GitBranch className="mt-0.5 size-4 shrink-0 text-brand" />
          ) : (
            <KeyRound className="mt-0.5 size-4 shrink-0 text-brand" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-foreground">{c.name}</span>
              {c.provider === 'github_app' && c.isOrg && (
                <Badge variant="outline" className="text-[10px]">
                  Org
                </Badge>
              )}
            </div>
            <div className="font-mono text-xs text-muted-foreground">
              {c.accountOrHost}
              {c.appSlug ? ` · @${c.appSlug}` : ''}
            </div>
            {c.lastError && (
              <div className="mt-1 max-w-xs text-xs text-destructive">{c.lastError}</div>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Type',
      cell: (c) => (
        <Badge variant="secondary" className="font-mono text-[11px]">
          {c.provider === 'github_app' ? 'GitHub App' : 'SSH Deploy Key'}
        </Badge>
      ),
    },
    {
      key: 'key',
      header: 'Credential / Public Key',
      hideBelowXl: true,
      cell: (c) =>
        c.publicKeyPreview ? (
          <div className="flex items-center gap-1.5">
            <code className="max-w-52 truncate rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {c.publicKeyPreview}
            </code>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Copy SSH public key"
              onClick={() => handleCopyKey(c.publicKeyPreview ?? '')}
            >
              <Copy />
            </Button>
          </div>
        ) : c.installationId ? (
          <span className="font-mono text-xs text-muted-foreground">
            Installation #{c.installationId}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            {c.appId ? `App #${c.appId} (Awaiting install)` : 'Awaiting GitHub registration'}
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (c) => <StatusBadge status={c.status} label={statusBadgeLabel(c.status)} />,
    },
    {
      key: 'createdAt',
      header: 'Added',
      hideBelowXl: true,
      cell: (c) => <span className="font-mono text-xs text-muted-foreground">{c.createdAt}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (c) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {renderContextualActions(c)}
          <Button size="sm" variant="outline" onClick={() => openEdit(c)}>
            <Pencil data-icon="inline-start" />
            <span>Edit</span>
          </Button>
          <Button size="icon-sm" variant="destructive" onClick={() => setDeleteTarget(c)}>
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {callbackError && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>GitHub App setup did not complete</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{callbackError}</span>
            <Button size="xs" variant="outline" onClick={() => setCallbackError(null)}>
              Dismiss
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {createdSshKey?.publicKeyPreview && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>SSH Deploy Key generated for {createdSshKey.name}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <span>
              Add this Ed25519 public key to your Git provider&apos;s Deploy Keys settings before
              importing repositories.
            </span>
            <div className="flex items-center gap-2 rounded-md border border-border bg-muted px-2.5 py-1.5">
              <code className="flex-1 truncate font-mono text-xs text-foreground">
                {createdSshKey.publicKeyPreview}
              </code>
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleCopyKey(createdSshKey.publicKeyPreview ?? '')}
              >
                <Copy data-icon="inline-start" />
                <span>Copy</span>
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setCreatedSshKey(null)}>
                Dismiss
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      <ResponsiveDataTable
        title="Git Connections & Credentials"
        headerAction={
          <Button variant="default" size="sm" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>Add Git Connection</span>
          </Button>
        }
        rows={gitConnections}
        rowKey={(c) => c.id}
        columns={columns}
        renderMobileCard={(c) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <span>{c.name}</span>
                  {c.provider === 'github_app' && c.isOrg && (
                    <Badge variant="outline" className="text-[10px]">
                      Org
                    </Badge>
                  )}
                </div>
                <div className="font-mono text-xs text-muted-foreground">
                  {c.accountOrHost}
                  {c.appSlug ? ` · @${c.appSlug}` : ''}
                </div>
              </div>
              <StatusBadge status={c.status} label={statusBadgeLabel(c.status)} />
            </div>
            {c.lastError && <div className="text-xs text-destructive">{c.lastError}</div>}
            {c.publicKeyPreview && (
              <div className="flex items-center justify-between gap-2 rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
                <span className="truncate">{c.publicKeyPreview}</span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => handleCopyKey(c.publicKeyPreview ?? '')}
                >
                  <Copy />
                </Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {renderContextualActions(c)}
              <Button size="sm" variant="outline" onClick={() => openEdit(c)}>
                <Pencil data-icon="inline-start" />
                <span>Edit</span>
              </Button>
              <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(c)}>
                <Trash2 data-icon="inline-start" />
                <span>Delete</span>
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalOpen}
        title={editing ? `Edit Git Connection — ${editing.name}` : 'Add Git Connection'}
        description="Connect a GitHub App for automatic deployments or generate an SSH deploy key."
        onClose={() => {
          if (!redirectingToGithub) setModalOpen(false);
        }}
        footer={
          <>
            <Button
              variant="outline"
              disabled={redirectingToGithub || createGit.isPending || updateGit.isPending}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={
                !canSubmit || redirectingToGithub || createGit.isPending || updateGit.isPending
              }
              onClick={handleSave}
            >
              {(redirectingToGithub || createGit.isPending || updateGit.isPending) && (
                <Loader2 className="animate-spin" data-icon="inline-start" />
              )}
              <span>
                {editing
                  ? 'Save Changes'
                  : provider === 'github_app'
                    ? 'Register on GitHub →'
                    : 'Generate SSH Key'}
              </span>
            </Button>
          </>
        }
      >
        <FieldGroup>
          {modalError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>Unable to save connection</AlertTitle>
              <AlertDescription>{modalError}</AlertDescription>
            </Alert>
          )}

          {redirectingToGithub && (
            <Alert>
              <Loader2 className="animate-spin" />
              <AlertTitle>Redirecting to GitHub (Step 1/2)</AlertTitle>
              <AlertDescription>
                Creating GitHub App manifest &amp; redirecting to GitHub to authorize your account.
              </AlertDescription>
            </Alert>
          )}

          {!editing && (
            <Field>
              <FieldLabel>Provider Type</FieldLabel>
              <Select
                value={provider}
                onValueChange={(v) => {
                  setProvider(v as 'github_app' | 'ssh_key');
                  setModalError(null);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="github_app">GitHub App (Push-to-Deploy Webhooks)</SelectItem>
                    <SelectItem value="ssh_key">
                      SSH Deploy Key (GitLab / Gitea / Bitbucket / Private)
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          )}

          {!editing && provider === 'github_app' && (
            <Field>
              <FieldLabel>GitHub Account Type</FieldLabel>
              <Select
                value={accountType}
                onValueChange={(v) => {
                  setAccountType(v as 'personal' | 'organization');
                  setModalError(null);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="personal">Personal Account</SelectItem>
                    <SelectItem value="organization">GitHub Organization</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          )}

          <Field>
            <FieldLabel htmlFor="git-name">Connection Name</FieldLabel>
            <Input
              id="git-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                provider === 'github_app'
                  ? isOrg
                    ? 'GitHub Org (my-org)'
                    : 'GitHub Personal'
                  : 'GitLab Production SSH'
              }
            />
          </Field>

          {(editing || provider === 'ssh_key' || isOrg) && (
            <Field>
              <FieldLabel htmlFor="git-host">
                {provider === 'github_app' ? 'GitHub Organization Handle' : 'Git SSH Host'}
              </FieldLabel>
              <Input
                id="git-host"
                value={accountOrHost}
                onChange={(e) => setAccountOrHost(e.target.value)}
                placeholder={provider === 'github_app' ? 'my-org' : 'git@gitlab.company.com'}
                className="font-mono"
              />
              <FieldDescription>
                {provider === 'github_app'
                  ? 'You must be an Owner or App Manager of this GitHub organization.'
                  : 'Private keys are encrypted at rest and never saved permanently on worker disks.'}
              </FieldDescription>
            </Field>
          )}

          {!editing && provider === 'github_app' && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">2-Step Automated GitHub Setup</div>
              <div>
                1. Click <span className="font-medium text-foreground">Register on GitHub</span> to
                create a private GitHub App from an official manifest.
              </div>
              <div>
                2. Choose <span className="font-medium text-foreground">All repositories</span> or{' '}
                <span className="font-medium text-foreground">Only select repositories</span> and
                click <span className="font-medium text-foreground">Install</span> — you will return
                to Dockhub automatically.
              </div>
            </div>
          )}
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete git connection ${deleteTarget?.name ?? ''}?`}
        description="Disconnects webhook push-to-deploy and removes stored credentials for this Git source."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteGit.mutate(deleteTarget.id);
            toast.push('Git Connection Removed', deleteTarget.name);
          }
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
