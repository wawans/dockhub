import { useRegistries, useTriggerApplicationDeploy, useUpdateApplication } from '@/api/queries';
import type { ApplicationItem } from '@/api/types';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { toAppPort } from '@/lib/ports';
import { useTheme } from '@/lib/theme';
import Editor from '@monaco-editor/react';
import { ChevronDown, Container, GitBranch, Layers, Lock, Rocket } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ComposeRiskAlert } from '../composeUtils';

type GitBuildEngine = 'laravel_preset' | 'railpack' | 'dockerfile' | 'compose';

export function AppSourceTab({
  app,
  onDeployed,
}: {
  app: ApplicationItem;
  onDeployed?: () => void;
}) {
  const { resolved: theme } = useTheme();
  const toast = useToast();
  const { data: registries = [] } = useRegistries();
  const updateApp = useUpdateApplication();
  const triggerDeploy = useTriggerApplicationDeploy();

  // Git fields
  const [repo, setRepo] = useState(app.repo);
  const [branch, setBranch] = useState(app.branch);
  const [isMonorepo, setIsMonorepo] = useState(app.isMonorepo);
  const [rootDir, setRootDir] = useState(app.rootDirectory);
  const [watchPathsText, setWatchPathsText] = useState(app.watchPaths.join(', '));
  const [useRepoRootContext, setUseRepoRootContext] = useState(app.useRepoRootContext);
  const [buildType, setBuildType] = useState<GitBuildEngine>(
    app.buildType === 'image' ? 'railpack' : app.buildType,
  );
  const [phpRuntime, setPhpRuntime] = useState<'frankenphp' | 'fpm_nginx'>(
    app.phpRuntime ?? 'frankenphp',
  );
  const [dockerfilePath, setDockerfilePath] = useState(app.dockerfilePath ?? 'Dockerfile');
  const [composeFilePath, setComposeFilePath] = useState(
    app.composeFilePath ?? 'docker-compose.yml',
  );

  // Compose inline field
  const [composeYaml, setComposeYaml] = useState(app.composeYaml ?? '');

  // Prebuilt image fields
  const [imageRegistryId, setImageRegistryId] = useState(app.registryId ?? 'public');
  const [appPort, setAppPort] = useState(String(app.exposedPort ?? 8080));

  useEffect(() => {
    setRepo(app.repo);
    setBranch(app.branch);
    setIsMonorepo(app.isMonorepo);
    setRootDir(app.rootDirectory);
    setWatchPathsText(app.watchPaths.join(', '));
    setUseRepoRootContext(app.useRepoRootContext);
    setBuildType(app.buildType === 'image' ? 'railpack' : app.buildType);
    setPhpRuntime(app.phpRuntime ?? 'frankenphp');
    setDockerfilePath(app.dockerfilePath ?? 'Dockerfile');
    setComposeFilePath(app.composeFilePath ?? 'docker-compose.yml');
    setComposeYaml(app.composeYaml ?? '');
    setImageRegistryId(app.registryId ?? 'public');
    setAppPort(String(app.exposedPort ?? 8080));
  }, [app]);

  const handleSave = (deployAfter: boolean) => {
    const payload =
      app.sourceType === 'compose'
        ? { composeYaml }
        : app.sourceType === 'image'
          ? {
              repo: repo.trim(),
              registryId: imageRegistryId === 'public' ? undefined : imageRegistryId,
              exposedPort: toAppPort(appPort),
            }
          : {
              repo: repo.trim(),
              branch: branch.trim() || 'main',
              isMonorepo,
              rootDirectory: isMonorepo ? rootDir.trim() || '/' : '/',
              useRepoRootContext: isMonorepo && useRepoRootContext,
              watchPaths: isMonorepo
                ? watchPathsText
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : [],
              buildType,
              phpRuntime: buildType === 'laravel_preset' ? phpRuntime : undefined,
              dockerfilePath:
                buildType === 'dockerfile' ? dockerfilePath.trim() || 'Dockerfile' : undefined,
              composeFilePath:
                buildType === 'compose'
                  ? composeFilePath.trim() || 'docker-compose.yml'
                  : undefined,
              exposedPort: buildType === 'compose' ? undefined : toAppPort(appPort),
            };

    updateApp.mutate(
      { id: app.id, input: payload },
      {
        onSuccess: () => {
          if (deployAfter) {
            triggerDeploy.mutate(app.id, {
              onSuccess: () => {
                toast.push(
                  'Source Saved & Deployment Started',
                  `${app.name} is deploying with your updated source settings.`,
                );
                onDeployed?.();
              },
            });
          } else {
            toast.push('Source Configuration Saved', `Updated source settings for ${app.name}.`);
          }
        },
      },
    );
  };

  const sourceBadge =
    app.sourceType === 'git'
      ? 'Git Repository'
      : app.sourceType === 'compose'
        ? 'Docker Compose Stack'
        : 'Prebuilt Docker Image';

  const SourceIcon =
    app.sourceType === 'git' ? GitBranch : app.sourceType === 'compose' ? Layers : Container;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="inline-flex items-center gap-2">
          <SourceIcon className="size-4 text-brand" />
          <span>Application Source</span>
        </CardTitle>
        <CardDescription>
          Manage where this application is built or pulled from. The primary source category stays
          locked after creation to protect volumes and routing.
        </CardDescription>
        <CardAction>
          <Badge variant="secondary" className="gap-1.5 font-mono text-[11px]">
            <Lock className="size-3" />
            <span>{sourceBadge}</span>
          </Badge>
        </CardAction>
      </CardHeader>

      <CardContent>
        {app.sourceType === 'git' && (
          <FieldGroup>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="src-git-repo">Git Repository</FieldLabel>
                <Input
                  id="src-git-repo"
                  value={repo}
                  onChange={(e) => setRepo(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="src-git-branch">Branch</FieldLabel>
                <Input
                  id="src-git-branch"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Build Engine</FieldLabel>
                <Select value={buildType} onValueChange={(v) => setBuildType(v as GitBuildEngine)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="laravel_preset">
                        Laravel Preset (No Dockerfile Needed)
                      </SelectItem>
                      <SelectItem value="railpack">
                        Railpack Auto-Build (JS / Python / Go / Rust)
                      </SelectItem>
                      <SelectItem value="dockerfile">Custom Dockerfile</SelectItem>
                      <SelectItem value="compose">Docker Compose (from Git)</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              {buildType === 'laravel_preset' && (
                <Field>
                  <FieldLabel>PHP Runtime</FieldLabel>
                  <Select
                    value={phpRuntime}
                    onValueChange={(v) => setPhpRuntime(v as 'frankenphp' | 'fpm_nginx')}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="frankenphp">FrankenPHP (Recommended)</SelectItem>
                        <SelectItem value="fpm_nginx">PHP-FPM + Nginx</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}

              {buildType === 'dockerfile' && (
                <Field>
                  <FieldLabel htmlFor="src-dockerfile-path">Dockerfile Path</FieldLabel>
                  <Input
                    id="src-dockerfile-path"
                    value={dockerfilePath}
                    onChange={(e) => setDockerfilePath(e.target.value)}
                    className="font-mono text-xs"
                  />
                </Field>
              )}

              {buildType === 'compose' && (
                <Field>
                  <FieldLabel htmlFor="src-compose-path">Compose File Path</FieldLabel>
                  <Input
                    id="src-compose-path"
                    value={composeFilePath}
                    onChange={(e) => setComposeFilePath(e.target.value)}
                    className="font-mono text-xs"
                  />
                </Field>
              )}
            </div>

            {buildType !== 'compose' && (
              <Field>
                <FieldLabel htmlFor="src-git-port">Application Port</FieldLabel>
                <Input
                  id="src-git-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={appPort}
                  onChange={(e) => setAppPort(e.target.value)}
                  className="font-mono text-xs sm:w-40"
                />
                <FieldDescription>
                  The port your app listens on inside the container. Traffic is routed here, and
                  your app also receives it as the <span className="font-mono">PORT</span> variable
                  unless you set PORT yourself.
                </FieldDescription>
              </Field>
            )}

            <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/25 p-3.5">
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="src-monorepo-switch">Monorepo</FieldLabel>
                  <FieldDescription>
                    Scope builds and automatic push triggers to a specific subdirectory.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="src-monorepo-switch"
                  checked={isMonorepo}
                  onCheckedChange={setIsMonorepo}
                />
              </Field>

              {isMonorepo && (
                <div className="flex flex-col gap-3 border-t border-border pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="src-root-dir">Root Directory</FieldLabel>
                      <Input
                        id="src-root-dir"
                        value={rootDir}
                        onChange={(e) => setRootDir(e.target.value)}
                        placeholder="/apps/api"
                        className="font-mono text-xs"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="src-watch-paths">Watch Paths</FieldLabel>
                      <Input
                        id="src-watch-paths"
                        value={watchPathsText}
                        onChange={(e) => setWatchPathsText(e.target.value)}
                        placeholder="apps/api/**, packages/shared/**"
                        className="font-mono text-xs"
                      />
                    </Field>
                  </div>
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor="src-root-ctx">
                        Use repository root (/) as Docker build context
                      </FieldLabel>
                      <FieldDescription>
                        Allow builds to access shared packages outside the root directory.
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      id="src-root-ctx"
                      checked={useRepoRootContext}
                      onCheckedChange={setUseRepoRootContext}
                    />
                  </Field>
                </div>
              )}
            </div>
          </FieldGroup>
        )}

        {app.sourceType === 'compose' && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-mono font-medium text-foreground">docker-compose.yml</span>
              <span>Target server: {app.nodeName}</span>
            </div>
            <div className="h-80 overflow-hidden rounded-lg border border-border">
              <Editor
                height="100%"
                defaultLanguage="yaml"
                theme={theme === 'dark' ? 'vs-dark' : 'light'}
                value={composeYaml}
                onChange={(val) => setComposeYaml(val ?? '')}
                options={{
                  minimap: { enabled: false },
                  fontSize: 12,
                  fontFamily: 'JetBrains Mono, monospace',
                  scrollBeyondLastLine: false,
                }}
              />
            </div>
            <ComposeRiskAlert yaml={composeYaml} />
          </div>
        )}

        {app.sourceType === 'image' && (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="src-image-ref">Docker Image Reference &amp; Tag</FieldLabel>
              <Input
                id="src-image-ref"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="ghcr.io/org/service:v1.0.0"
                className="font-mono text-xs"
              />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Registry Credentials</FieldLabel>
                <Select value={imageRegistryId} onValueChange={setImageRegistryId}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="public">Public Registry (No Auth)</SelectItem>
                      {registries.map((reg) => (
                        <SelectItem key={reg.id} value={reg.id}>
                          {reg.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="src-image-port">Container Port</FieldLabel>
                <Input
                  id="src-image-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={appPort}
                  onChange={(e) => setAppPort(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
            </div>
          </FieldGroup>
        )}
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Changes apply on the next deployment.</span>
        <ButtonGroup>
          <Button
            variant="default"
            size="sm"
            disabled={updateApp.isPending || triggerDeploy.isPending}
            onClick={() => handleSave(false)}
          >
            Save
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="default"
                size="icon-sm"
                aria-label="More save options"
                disabled={updateApp.isPending || triggerDeploy.isPending}
              >
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleSave(true)}>
                <Rocket className="size-3.5" />
                <span>Save &amp; Deploy</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      </CardFooter>
    </Card>
  );
}
