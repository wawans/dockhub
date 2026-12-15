import {
  useDiscoverApplicationEnv,
  useTriggerApplicationDeploy,
  useUpdateApplication,
} from '@/api/queries';
import type { ApplicationItem, DiscoveredEnvResult } from '@/api/types';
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
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useTheme } from '@/lib/theme';
import Editor from '@monaco-editor/react';
import {
  Check,
  ChevronDown,
  Code2,
  Copy,
  Eye,
  EyeOff,
  List,
  Loader2,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

interface EnvRow {
  id: string;
  key: string;
  value: string;
}

function parseEnvText(text: string): EnvRow[] {
  const rows: EnvRow[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]?.trim() ?? '';
    if (!raw || raw.startsWith('#')) continue;
    const eqIdx = raw.indexOf('=');
    if (eqIdx > 0) {
      rows.push({
        id: `env-row-${i}-${raw.slice(0, eqIdx).trim()}`,
        key: raw.slice(0, eqIdx).trim(),
        value: raw.slice(eqIdx + 1).trim(),
      });
    }
  }
  return rows;
}

function serializeEnvRows(rows: EnvRow[]): string {
  return rows
    .filter((r) => r.key.trim().length > 0)
    .map((r) => `${r.key.trim()}=${r.value}`)
    .join('\n');
}

export function AppEnvironmentTab({
  app,
  onDeployed,
}: {
  app: ApplicationItem;
  onDeployed?: () => void;
}) {
  const { resolved: theme } = useTheme();
  const toast = useToast();
  const updateApp = useUpdateApplication();
  const triggerDeploy = useTriggerApplicationDeploy();
  const discoverEnv = useDiscoverApplicationEnv();
  const [discovered, setDiscovered] = useState<DiscoveredEnvResult | null>(null);

  // Section 1 — Custom environment variables
  const [customMode, setCustomMode] = useState<'text' | 'form'>('text');
  const [customRevealed, setCustomRevealed] = useState(false);
  const [customText, setCustomText] = useState(app.customEnvText);
  const [customRows, setCustomRows] = useState<EnvRow[]>(() => parseEnvText(app.customEnvText));
  const [availableAtBuildTime, setAvailableAtBuildTime] = useState(app.availableAtBuildTime);
  const [copiedCustom, setCopiedCustom] = useState(false);
  const [savedPendingDeploy, setSavedPendingDeploy] = useState(false);

  // Section 2 — System-injected variables (read-only)
  const [injectedMode, setInjectedMode] = useState<'text' | 'list'>('text');
  const [injectedRevealed, setInjectedRevealed] = useState(false);
  const [copiedInjected, setCopiedInjected] = useState(false);

  useEffect(() => {
    setCustomText(app.customEnvText);
    setCustomRows(parseEnvText(app.customEnvText));
    setAvailableAtBuildTime(app.availableAtBuildTime);
    setSavedPendingDeploy(false);
  }, [app.customEnvText, app.availableAtBuildTime]);

  const injectedRows = useMemo(() => parseEnvText(app.injectedEnvText), [app.injectedEnvText]);

  const handleSwitchCustomMode = (next: 'text' | 'form') => {
    if (next === customMode) return;
    if (next === 'form') {
      setCustomRows(parseEnvText(customText));
    } else {
      setCustomText(serializeEnvRows(customRows));
    }
    setCustomMode(next);
  };

  const currentEnvText = customMode === 'text' ? customText : serializeEnvRows(customRows);

  const configuredKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const row of parseEnvText(currentEnvText)) {
      keys.add(row.key);
    }
    return keys;
  }, [currentEnvText]);

  const appendEnvEntries = (entries: { key: string; value: string }[]) => {
    if (entries.length === 0) return;
    const existingRows = parseEnvText(currentEnvText);
    const existingKeys = new Set(existingRows.map((r) => r.key));
    const toAdd = entries.filter((e) => !existingKeys.has(e.key));
    if (toAdd.length === 0) {
      toast.push('Already Configured', 'All selected environment variables are already present.');
      return;
    }
    const nextRows: EnvRow[] = [
      ...existingRows,
      ...toAdd.map((e, i) => ({
        id: `env-discovered-${Date.now()}-${i}-${e.key}`,
        key: e.key,
        value: e.value,
      })),
    ];
    setCustomRows(nextRows);
    setCustomText(serializeEnvRows(nextRows));
    setCustomRevealed(true);
    setSavedPendingDeploy(true);
    toast.push(
      'Variables Added',
      `Added ${toAdd.length} variable${toAdd.length > 1 ? 's' : ''}. Review values and click Save.`,
    );
  };

  const handleDiscoverEnv = () => {
    discoverEnv.mutate(app.id, {
      onSuccess: (res) => {
        setDiscovered(res);
        if (res.data.length === 0) {
          toast.push(
            'No Variables Detected',
            res.note ?? 'No .env.example, Compose variables, or Dockerfile ENV entries were found.',
          );
        } else {
          toast.push(
            'Variables Detected',
            `Found ${res.data.length} variable${res.data.length > 1 ? 's' : ''} from ${res.sources.join(', ')}.`,
          );
        }
      },
      onError: (err) => {
        toast.push(
          'Discovery Failed',
          err instanceof Error ? err.message : 'Unable to inspect application source.',
          'error',
        );
      },
    });
  };

  const handleSave = (deployAfter: boolean) => {
    const finalText = currentEnvText;
    setCustomText(finalText);
    setCustomRows(parseEnvText(finalText));

    updateApp.mutate(
      {
        id: app.id,
        input: {
          customEnvText: finalText,
          availableAtBuildTime,
        },
      },
      {
        onSuccess: () => {
          if (deployAfter) {
            setSavedPendingDeploy(false);
            triggerDeploy.mutate(app.id, {
              onSuccess: () => {
                toast.push(
                  'Environment Saved & Deploying',
                  `${app.name} is redeploying with your updated variables.`,
                );
                onDeployed?.();
              },
            });
          } else {
            setSavedPendingDeploy(true);
            toast.push(
              'Environment Variables Saved',
              'Redeploy when ready to apply changes to running containers.',
            );
          }
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Section 1: Custom environment variables */}
      <Card>
        <CardHeader>
          <CardTitle>Custom environment variables</CardTitle>
          <CardDescription>
            Add your custom environment variables in the format{' '}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
              KEY=value
            </code>
            , each on a new line, or switch to Form view. Values are encrypted at rest and redacted
            in logs.
          </CardDescription>
          <CardAction className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={discoverEnv.isPending}
              onClick={handleDiscoverEnv}
            >
              {discoverEnv.isPending ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <Sparkles data-icon="inline-start" />
              )}
              <span>{discoverEnv.isPending ? 'Scanning...' : 'Detect from Source'}</span>
            </Button>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={customMode}
              onValueChange={(v) => {
                if (v === 'text' || v === 'form') handleSwitchCustomMode(v);
              }}
            >
              <ToggleGroupItem value="text" className="gap-1.5 text-xs">
                <Code2 className="size-3.5" />
                <span>Text view</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="form" className="gap-1.5 text-xs">
                <List className="size-3.5" />
                <span>Form view</span>
              </ToggleGroupItem>
            </ToggleGroup>
            {customRevealed && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(currentEnvText);
                    setCopiedCustom(true);
                    toast.push('Copied', 'Custom environment variables copied to clipboard.');
                    window.setTimeout(() => setCopiedCustom(false), 1600);
                  }}
                >
                  {copiedCustom ? (
                    <Check data-icon="inline-start" />
                  ) : (
                    <Copy data-icon="inline-start" />
                  )}
                  <span>{copiedCustom ? 'Copied' : 'Copy'}</span>
                </Button>
                <Button size="sm" variant="outline" onClick={() => setCustomRevealed(false)}>
                  <EyeOff data-icon="inline-start" />
                  <span>Hide secrets</span>
                </Button>
              </>
            )}
          </CardAction>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {discovered && (
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-foreground">
                      Detected from source ({discovered.data.length})
                    </span>
                    {discovered.sources.map((src) => (
                      <Badge key={src} variant="outline" className="font-mono text-[10px]">
                        {src}
                      </Badge>
                    ))}
                  </div>
                  {discovered.note && (
                    <span className="text-[11px] text-muted-foreground">{discovered.note}</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {discovered.data.some((item) => !configuredKeys.has(item.key)) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        appendEnvEntries(
                          discovered.data
                            .filter((item) => !configuredKeys.has(item.key))
                            .map((item) => ({ key: item.key, value: item.defaultValue ?? '' })),
                        )
                      }
                    >
                      <Plus data-icon="inline-start" />
                      <span>Add All Missing</span>
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setDiscovered(null)}>
                    Dismiss
                  </Button>
                </div>
              </div>

              {discovered.data.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No environment variable references were found in this application&apos;s Compose
                  file, repository templates, or running containers.
                </p>
              ) : (
                <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border bg-background">
                  {discovered.data.map((item) => {
                    const isConfigured = configuredKeys.has(item.key);
                    return (
                      <div
                        key={item.key}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-medium text-foreground">
                              {item.key}
                            </span>
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {item.source}
                            </Badge>
                            {item.required && (
                              <Badge variant="secondary" className="text-[10px]">
                                Required
                              </Badge>
                            )}
                            {isConfigured && (
                              <Badge variant="outline" className="text-[10px] text-status-healthy">
                                Configured
                              </Badge>
                            )}
                          </div>
                          {item.defaultValue !== null && item.defaultValue !== '' && (
                            <span className="truncate font-mono text-[11px] text-muted-foreground">
                              Default: {item.defaultValue}
                            </span>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isConfigured}
                          onClick={() =>
                            appendEnvEntries([{ key: item.key, value: item.defaultValue ?? '' }])
                          }
                        >
                          <Plus data-icon="inline-start" />
                          <span>{isConfigured ? 'Added' : 'Add'}</span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="relative overflow-hidden rounded-lg border border-border">
            {customMode === 'text' ? (
              <div
                className={customRevealed ? 'h-64' : 'pointer-events-none h-64 blur-sm select-none'}
              >
                <Editor
                  height="100%"
                  defaultLanguage="ini"
                  theme={theme === 'dark' ? 'vs-dark' : 'light'}
                  value={customText}
                  onChange={(val) => setCustomText(val ?? '')}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 12,
                    fontFamily: 'JetBrains Mono, monospace',
                    scrollBeyondLastLine: false,
                    readOnly: !customRevealed,
                  }}
                />
              </div>
            ) : (
              <div
                className={`flex min-h-64 flex-col gap-2.5 bg-background p-4 ${
                  customRevealed ? '' : 'pointer-events-none blur-sm select-none'
                }`}
              >
                {customRows.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    No custom environment variables yet. Click Add variable below.
                  </p>
                ) : (
                  customRows.map((row) => (
                    <div
                      key={row.id}
                      className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_auto]"
                    >
                      <Input
                        value={row.key}
                        onChange={(e) =>
                          setCustomRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                          )
                        }
                        placeholder="VARIABLE_NAME"
                        className="font-mono text-xs"
                      />
                      <Input
                        value={row.value}
                        onChange={(e) =>
                          setCustomRows((prev) =>
                            prev.map((r) =>
                              r.id === row.id ? { ...r, value: e.target.value } : r,
                            ),
                          )
                        }
                        placeholder="value"
                        className="font-mono text-xs"
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Remove variable"
                        onClick={() => setCustomRows((prev) => prev.filter((r) => r.id !== row.id))}
                      >
                        <Trash2 className="size-4 text-muted-foreground" />
                      </Button>
                    </div>
                  ))
                )}
                <div className="pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setCustomRows((prev) => [
                        ...prev,
                        { id: `env-row-${Date.now()}`, key: '', value: '' },
                      ])
                    }
                  >
                    <Plus data-icon="inline-start" />
                    <span>Add variable</span>
                  </Button>
                </div>
              </div>
            )}

            {!customRevealed && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/80 px-4 text-center backdrop-blur-xs">
                <p className="text-sm font-medium text-foreground">
                  Custom environment variables might contain sensitive information.
                </p>
                <Button size="sm" variant="secondary" onClick={() => setCustomRevealed(true)}>
                  <Eye data-icon="inline-start" />
                  <span>Reveal secrets</span>
                </Button>
              </div>
            )}
          </div>

          {app.sourceType === 'git' && (
            <Field orientation="horizontal" className="rounded-lg border border-border p-3">
              <FieldContent>
                <FieldLabel htmlFor="env-build-time">Available during build</FieldLabel>
                <FieldDescription>
                  Pass custom variables into the build step (useful for Vite, React, or Next.js
                  frontend variables).
                </FieldDescription>
              </FieldContent>
              <Switch
                id="env-build-time"
                checked={availableAtBuildTime}
                onCheckedChange={setAvailableAtBuildTime}
              />
            </Field>
          )}
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {savedPendingDeploy ? (
              <Badge variant="outline" className="font-mono text-[11px] text-status-warning">
                Saved · Redeploy required to apply
              </Badge>
            ) : (
              <span>Click Save to store changes, or Save &amp; Deploy to roll out.</span>
            )}
          </div>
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

      {/* Section 2: System-injected variables (read-only) */}
      <Card>
        <CardHeader>
          <CardTitle>Injected variables</CardTitle>
          <CardDescription>
            Dockhub injects these variables into your environment automatically. You can&apos;t edit
            them, but you can override them with your own custom environment variables above.
          </CardDescription>
          <CardAction className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={discoverEnv.isPending}
              onClick={handleDiscoverEnv}
            >
              {discoverEnv.isPending ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <Sparkles data-icon="inline-start" />
              )}
              <span>{discoverEnv.isPending ? 'Scanning...' : 'Detect from Source'}</span>
            </Button>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={injectedMode}
              onValueChange={(v) => {
                if (v === 'text' || v === 'list') setInjectedMode(v);
              }}
            >
              <ToggleGroupItem value="text" className="gap-1.5 text-xs">
                <Code2 className="size-3.5" />
                <span>Text view</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="list" className="gap-1.5 text-xs">
                <List className="size-3.5" />
                <span>List view</span>
              </ToggleGroupItem>
            </ToggleGroup>
            {injectedRevealed && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(app.injectedEnvText);
                    setCopiedInjected(true);
                    toast.push('Copied', 'Injected variables copied to clipboard.');
                    window.setTimeout(() => setCopiedInjected(false), 1600);
                  }}
                >
                  {copiedInjected ? (
                    <Check data-icon="inline-start" />
                  ) : (
                    <Copy data-icon="inline-start" />
                  )}
                  <span>{copiedInjected ? 'Copied' : 'Copy'}</span>
                </Button>
                <Button size="sm" variant="outline" onClick={() => setInjectedRevealed(false)}>
                  <EyeOff data-icon="inline-start" />
                  <span>Hide secrets</span>
                </Button>
              </>
            )}
          </CardAction>
        </CardHeader>

        <CardContent>
          <div className="relative overflow-hidden rounded-lg border border-border">
            {injectedMode === 'text' ? (
              <div
                className={
                  injectedRevealed ? 'h-52' : 'pointer-events-none h-52 blur-sm select-none'
                }
              >
                <Editor
                  height="100%"
                  defaultLanguage="ini"
                  theme={theme === 'dark' ? 'vs-dark' : 'light'}
                  value={app.injectedEnvText}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 12,
                    fontFamily: 'JetBrains Mono, monospace',
                    scrollBeyondLastLine: false,
                    readOnly: true,
                  }}
                />
              </div>
            ) : (
              <div
                className={`divide-y divide-border bg-background ${
                  injectedRevealed ? '' : 'pointer-events-none blur-sm select-none'
                }`}
              >
                {injectedRows.map((row) => (
                  <div
                    key={row.id}
                    className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="font-mono text-xs font-medium text-foreground">{row.key}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {!injectedRevealed && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/80 px-4 text-center backdrop-blur-xs">
                <p className="text-sm font-medium text-foreground">
                  Injected variables might contain sensitive information.
                </p>
                <Button size="sm" variant="secondary" onClick={() => setInjectedRevealed(true)}>
                  <Eye data-icon="inline-start" />
                  <span>Reveal secrets</span>
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
