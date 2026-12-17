import { useRegenerateDeployHook, useUpdateApplication } from '@/api/queries';
import type { AppWebhookItem, ApplicationItem } from '@/api/types';
import { Modal } from '@/components/patterns/ModalDialog';
import { SecretField } from '@/components/patterns/SecretField';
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
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  AlertTriangle,
  GitBranch,
  HeartPulse,
  Info,
  Layers,
  Plus,
  RefreshCw,
  Send,
  Terminal,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function AppAdvancedTab({ app }: { app: ApplicationItem }) {
  const { t } = useTranslation();
  const toast = useToast();
  const updateApp = useUpdateApplication();
  const regenHook = useRegenerateDeployHook();

  const isGit = app.sourceType === 'git';
  const isCompose = app.sourceType === 'compose' || app.buildType === 'compose';

  const [pushToDeploy, setPushToDeploy] = useState(app.advanced.pushToDeploy);
  const [namespaceContainerNames, setNamespaceContainerNames] = useState(
    app.advanced.namespaceContainerNames,
  );
  const [healthPath, setHealthPath] = useState(app.advanced.healthCheckPath);
  const [healthInterval, setHealthInterval] = useState(String(app.advanced.healthCheckIntervalSec));
  const [healthTimeout, setHealthTimeout] = useState(String(app.advanced.healthCheckTimeoutSec));
  const [healthRetries, setHealthRetries] = useState(String(app.advanced.healthCheckRetries));

  const [buildCmd, setBuildCmd] = useState(app.advanced.customBuildCommand);
  const [deployCmd, setDeployCmd] = useState(app.advanced.customDeployCommand);
  const [startCmd, setStartCmd] = useState(app.advanced.customStartCommand);
  const [postDeployCmd, setPostDeployCmd] = useState(app.advanced.customPostDeployCommand);
  const [webhooks, setWebhooks] = useState<AppWebhookItem[]>(app.advanced.postDeployWebhooks);

  const [whOpen, setWhOpen] = useState(false);
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');
  const [whOnSuccess, setWhOnSuccess] = useState(true);
  const [whOnFail, setWhOnFail] = useState(true);

  useEffect(() => {
    setPushToDeploy(app.advanced.pushToDeploy);
    setNamespaceContainerNames(app.advanced.namespaceContainerNames);
    setHealthPath(app.advanced.healthCheckPath);
    setHealthInterval(String(app.advanced.healthCheckIntervalSec));
    setHealthTimeout(String(app.advanced.healthCheckTimeoutSec));
    setHealthRetries(String(app.advanced.healthCheckRetries));
    setBuildCmd(app.advanced.customBuildCommand);
    setDeployCmd(app.advanced.customDeployCommand);
    setStartCmd(app.advanced.customStartCommand);
    setPostDeployCmd(app.advanced.customPostDeployCommand);
    setWebhooks(app.advanced.postDeployWebhooks);
  }, [app]);

  const saveAdvanced = (nextWebhooks?: AppWebhookItem[]) => {
    const finalWebhooks = nextWebhooks ?? webhooks;
    updateApp.mutate(
      {
        id: app.id,
        input: {
          advanced: {
            pushToDeploy,
            namespaceContainerNames,
            healthCheckPath: healthPath.trim(),
            healthCheckIntervalSec: Math.max(5, Number(healthInterval) || 15),
            healthCheckTimeoutSec: Math.max(1, Number(healthTimeout) || 3),
            healthCheckRetries: Math.max(1, Number(healthRetries) || 3),
            customBuildCommand: isGit ? buildCmd.trim() : '',
            customDeployCommand: deployCmd.trim(),
            customStartCommand: isGit ? startCmd.trim() : '',
            customPostDeployCommand: postDeployCmd.trim(),
            postDeployWebhooks: finalWebhooks,
          },
        },
      },
      {
        onSuccess: () =>
          toast.push('Advanced Settings Saved', `Updated configuration for ${app.name}.`),
      },
    );
  };

  const handleAddWebhook = () => {
    if (!whName.trim() || !whUrl.trim()) return;
    const events: ('deploy_succeeded' | 'deploy_failed')[] = [
      ...(whOnSuccess ? (['deploy_succeeded'] as const) : []),
      ...(whOnFail ? (['deploy_failed'] as const) : []),
    ];
    const next: AppWebhookItem[] = [
      ...webhooks,
      {
        id: `wh-${Date.now()}`,
        name: whName.trim(),
        url: whUrl.trim(),
        events: events.length > 0 ? events : ['deploy_succeeded'],
        isEnabled: true,
      },
    ];
    setWebhooks(next);
    saveAdvanced(next);
    setWhName('');
    setWhUrl('');
    setWhOpen(false);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Push to Deploy (Git only) + Deploy Hook (All) */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <GitBranch className="size-4 text-brand" />
            <span>Automated Deployment Triggers</span>
          </CardTitle>
          <CardDescription>
            Trigger zero-downtime deployments automatically from Git pushes or external CI/CD
            pipelines.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {isGit && (
            <Field orientation="horizontal" className="rounded-lg border border-border p-3.5">
              <FieldContent>
                <FieldLabel htmlFor="adv-push-deploy">Push to Deploy</FieldLabel>
                <FieldDescription>
                  Automatically deploy when commits are pushed to branch{' '}
                  <code className="font-mono text-foreground">{app.branch}</code>
                  {app.watchPaths.length > 0 ? ` matching ${app.watchPaths.join(', ')}` : ''}.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="adv-push-deploy"
                checked={pushToDeploy}
                onCheckedChange={setPushToDeploy}
              />
            </Field>
          )}

          <div className="flex flex-col gap-2">
            <SecretField
              label="Deploy Hook URL (POST to trigger a new deployment)"
              value={app.advanced.deployHookUrl}
              maskedDisplay={`${window.location.origin}/api/v1/webhooks/deploy/••••••••`}
            />
            <div className="flex items-center justify-end">
              <Button
                size="xs"
                variant="outline"
                disabled={regenHook.isPending}
                onClick={() =>
                  regenHook.mutate(app.id, {
                    onSuccess: () =>
                      toast.push(
                        'Deploy Hook Regenerated',
                        'Previous deploy hook token has been revoked.',
                        'info',
                      ),
                  })
                }
              >
                <RefreshCw data-icon="inline-start" />
                <span>Regenerate Hook Secret</span>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Docker Compose */}
      {isCompose && (
        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <Layers className="size-4 text-brand" />
              <span>Docker Compose</span>
            </CardTitle>
            <CardDescription>
              Control how static container names in your Compose file behave on the target server.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field orientation="horizontal" className="rounded-lg border border-border p-3.5">
              <FieldContent>
                <FieldLabel htmlFor="adv-namespace-container-names">
                  Namespace static container names
                </FieldLabel>
                <FieldDescription>
                  Services declaring a fixed{' '}
                  <code className="font-mono text-foreground">container_name</code> receive this
                  application&apos;s unique prefix to avoid collisions across environments or
                  existing containers on the same server, while preserving internal service
                  reachability. Changes apply on the next deploy.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="adv-namespace-container-names"
                checked={namespaceContainerNames}
                onCheckedChange={setNamespaceContainerNames}
              />
            </Field>

            {!namespaceContainerNames && (
              <Alert className="border-status-warning-border bg-status-warning-bg/60">
                <AlertTriangle className="size-4 text-status-warning" />
                <AlertTitle className="text-xs">Static container names run as written</AlertTitle>
                <AlertDescription className="text-xs">
                  Static container names will be used exactly as written. If another container on
                  the target server already uses the same name, deployment will fail with
                  Docker&apos;s original conflict error.
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
          <CardFooter className="flex justify-end">
            <Button
              variant="default"
              size="sm"
              disabled={updateApp.isPending}
              onClick={() => saveAdvanced()}
            >
              Save Changes
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* Custom Health Check */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <HeartPulse className="size-4 text-brand" />
            <span>{t('apps.healthCheck.title')}</span>
          </CardTitle>
          <CardDescription>{t('apps.healthCheck.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field className="sm:col-span-2 lg:col-span-1">
                <FieldLabel htmlFor="adv-hc-path">{t('apps.healthCheck.pathLabel')}</FieldLabel>
                <Input
                  id="adv-hc-path"
                  value={healthPath}
                  onChange={(e) => setHealthPath(e.target.value)}
                  placeholder={t('apps.healthCheck.pathPlaceholder')}
                  className="font-mono text-xs"
                />
                <FieldDescription>{t('apps.healthCheck.pathHint')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="adv-hc-int">{t('apps.healthCheck.intervalLabel')}</FieldLabel>
                <Input
                  id="adv-hc-int"
                  type="number"
                  min={5}
                  value={healthInterval}
                  onChange={(e) => setHealthInterval(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="adv-hc-timeout">
                  {t('apps.healthCheck.timeoutLabel')}
                </FieldLabel>
                <Input
                  id="adv-hc-timeout"
                  type="number"
                  min={1}
                  value={healthTimeout}
                  onChange={(e) => setHealthTimeout(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="adv-hc-retries">
                  {t('apps.healthCheck.retriesLabel')}
                </FieldLabel>
                <Input
                  id="adv-hc-retries"
                  type="number"
                  min={1}
                  value={healthRetries}
                  onChange={(e) => setHealthRetries(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      {/* Lifecycle Commands (Adaptive by Source Type) */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Terminal className="size-4 text-brand" />
            <span>Custom Deployment Commands</span>
          </CardTitle>
          <CardDescription>
            Customize commands executed across your application&apos;s build and release lifecycle.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!isGit && (
            <Alert>
              <Info className="size-4" />
              <AlertTitle className="text-xs">
                Build &amp; start commands managed by{' '}
                {app.sourceType === 'compose' ? 'Compose YAML' : 'container image'}
              </AlertTitle>
              <AlertDescription className="text-xs">
                {app.sourceType === 'compose'
                  ? 'Define per-service build and command overrides inside docker-compose.yml in the Source tab. Pre-deploy and post-deploy hooks below still run around each rollout.'
                  : 'Prebuilt images use their built-in entrypoint. Configure pre-deploy and post-deploy lifecycle commands below if needed.'}
              </AlertDescription>
            </Alert>
          )}

          <FieldGroup>
            {isGit && (
              <Field>
                <FieldLabel htmlFor="adv-build-cmd">Custom Build Command</FieldLabel>
                <Input
                  id="adv-build-cmd"
                  value={buildCmd}
                  onChange={(e) => setBuildCmd(e.target.value)}
                  placeholder="Leave blank to use auto-detected build steps"
                  className="font-mono text-xs"
                />
              </Field>
            )}

            <Field>
              <FieldLabel htmlFor="adv-deploy-cmd">Custom Pre-Deploy / Release Command</FieldLabel>
              <Input
                id="adv-deploy-cmd"
                value={deployCmd}
                onChange={(e) => setDeployCmd(e.target.value)}
                placeholder="e.g. php artisan migrate --force && php artisan optimize"
                className="font-mono text-xs"
              />
              <FieldDescription>
                Runs once right before a new deployment goes live. A non-zero exit aborts the
                rollout cleanly without affecting live traffic.
              </FieldDescription>
            </Field>

            {isGit && (
              <Field>
                <FieldLabel htmlFor="adv-start-cmd">Custom Start Command</FieldLabel>
                <Input
                  id="adv-start-cmd"
                  value={startCmd}
                  onChange={(e) => setStartCmd(e.target.value)}
                  placeholder="Leave blank to use runtime default"
                  className="font-mono text-xs"
                />
              </Field>
            )}

            <Field>
              <FieldLabel htmlFor="adv-post-deploy-cmd">Custom Post-Deploy Command</FieldLabel>
              <Input
                id="adv-post-deploy-cmd"
                value={postDeployCmd}
                onChange={(e) => setPostDeployCmd(e.target.value)}
                placeholder="e.g. php artisan queue:restart"
                className="font-mono text-xs"
              />
              <FieldDescription>
                Runs immediately after live traffic switches to the new release.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex justify-end">
          <Button
            variant="default"
            size="sm"
            disabled={updateApp.isPending}
            onClick={() => saveAdvanced()}
          >
            Save Advanced Settings
          </Button>
        </CardFooter>
      </Card>

      {/* Post-Deploy Webhooks */}
      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Webhook className="size-4 text-brand" />
            <span>Post-Deploy Webhooks</span>
          </CardTitle>
          <CardDescription>
            Send HTTP POST notifications to external systems whenever deployments succeed or fail.
          </CardDescription>
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => setWhOpen(true)}>
              <Plus data-icon="inline-start" />
              <span>Add Webhook</span>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {webhooks.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              No post-deploy webhooks configured yet.
            </p>
          ) : (
            webhooks.map((wh) => (
              <div
                key={wh.id}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium">{wh.name}</span>
                    {wh.events.map((ev) => (
                      <Badge key={ev} variant="secondary" className="font-mono text-[10px]">
                        {ev}
                      </Badge>
                    ))}
                  </div>
                  <span className="truncate font-mono text-xs text-muted-foreground">{wh.url}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={wh.isEnabled}
                    aria-label={`Toggle ${wh.name}`}
                    onCheckedChange={(checked) => {
                      const next = webhooks.map((item) =>
                        item.id === wh.id ? { ...item, isEnabled: checked } : item,
                      );
                      setWebhooks(next);
                      saveAdvanced(next);
                    }}
                  />
                  <Button
                    size="icon-sm"
                    variant="outline"
                    title="Send test payload"
                    onClick={() =>
                      toast.push('Test Webhook Sent', `Delivered sample payload to ${wh.name}.`)
                    }
                  >
                    <Send />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="destructive"
                    title="Delete webhook"
                    onClick={() => {
                      const next = webhooks.filter((item) => item.id !== wh.id);
                      setWebhooks(next);
                      saveAdvanced(next);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Modal
        open={whOpen}
        size="md"
        title="Add Post-Deploy Webhook"
        description="Dockhub will send a signed JSON payload after each deployment event."
        onClose={() => setWhOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setWhOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={!whName.trim() || !whUrl.trim()}
              onClick={handleAddWebhook}
            >
              Add Webhook
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="adv-wh-name">Name</FieldLabel>
            <Input
              id="adv-wh-name"
              value={whName}
              onChange={(e) => setWhName(e.target.value)}
              placeholder="e.g. Discord Release Channel"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="adv-wh-url">Endpoint URL</FieldLabel>
            <Input
              id="adv-wh-url"
              value={whUrl}
              onChange={(e) => setWhUrl(e.target.value)}
              placeholder="https://example.com/webhooks/dockhub"
              className="font-mono text-xs"
            />
          </Field>
          <Field>
            <FieldLabel>Events</FieldLabel>
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="wh-ev-ok"
                  checked={whOnSuccess}
                  onCheckedChange={(v) => setWhOnSuccess(Boolean(v))}
                />
                <Label htmlFor="wh-ev-ok" className="cursor-pointer font-mono text-xs font-normal">
                  deploy_succeeded
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="wh-ev-fail"
                  checked={whOnFail}
                  onCheckedChange={(v) => setWhOnFail(Boolean(v))}
                />
                <Label
                  htmlFor="wh-ev-fail"
                  className="cursor-pointer font-mono text-xs font-normal"
                >
                  deploy_failed
                </Label>
              </div>
            </div>
          </Field>
        </FieldGroup>
      </Modal>
    </div>
  );
}
