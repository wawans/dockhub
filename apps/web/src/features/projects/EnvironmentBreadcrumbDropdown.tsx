import { useAddProjectEnvironment } from '@/api/queries';
import type { ProjectEnvironmentItem, ProjectItem } from '@/api/types';
import { Modal } from '@/components/patterns/ModalDialog';
import { useToast } from '@/components/patterns/useToast';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { useState } from 'react';

const ENV_PRESETS = ['production', 'staging', 'development', 'custom'] as const;
type EnvPreset = (typeof ENV_PRESETS)[number];

interface EnvironmentBreadcrumbDropdownProps {
  project: ProjectItem;
  activeEnv: ProjectEnvironmentItem;
  onSelectEnvironment: (envName: string) => void;
}

export function EnvironmentBreadcrumbDropdown({
  project,
  activeEnv,
  onSelectEnvironment,
}: EnvironmentBreadcrumbDropdownProps) {
  const toast = useToast();
  const addEnv = useAddProjectEnvironment();

  const [createOpen, setCreateOpen] = useState(false);
  const [preset, setPreset] = useState<EnvPreset>('staging');
  const [customName, setCustomName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const openCreateModal = () => {
    const existing = new Set(project.environments.map((e) => e.name.toLowerCase()));
    const firstAvailable =
      (['staging', 'development', 'production'] as const).find((p) => !existing.has(p)) ?? 'custom';
    setPreset(firstAvailable);
    setCustomName('');
    setErrorMsg(null);
    setCreateOpen(true);
  };

  const handleCreateEnv = () => {
    const raw = preset === 'custom' ? customName : preset;
    const cleaned = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');

    if (!cleaned) {
      setErrorMsg('Please enter an environment name.');
      return;
    }
    if (project.environments.some((e) => e.name.toLowerCase() === cleaned)) {
      setErrorMsg(`Environment "${cleaned}" already exists in ${project.name}.`);
      return;
    }

    addEnv.mutate(
      { slug: project.slug, name: cleaned },
      {
        onSuccess: () => {
          toast.push('Environment Created', `${cleaned} added to ${project.name}.`);
          setCreateOpen(false);
          onSelectEnvironment(cleaned);
        },
        onError: (err) => {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to create environment.');
        },
      },
    );
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 gap-1 rounded-md px-1.5 font-mono text-xs font-medium text-foreground"
          >
            <span>{activeEnv.name}</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuLabel>Switch Environment</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {project.environments.map((envItem) => (
              <DropdownMenuItem
                key={envItem.id}
                onClick={() => onSelectEnvironment(envItem.name)}
                className="justify-between font-mono text-xs"
              >
                <span>{envItem.name}</span>
                {envItem.id === activeEnv.id && <Check className="size-3.5 text-brand" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={openCreateModal}>
            <Plus className="size-3.5" />
            <span>New Environment</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Modal
        open={createOpen}
        size="md"
        title="New Project Environment"
        description={`Create an isolated environment inside ${project.name}.`}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" disabled={addEnv.isPending} onClick={handleCreateEnv}>
              Create Environment
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel>Environment</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {ENV_PRESETS.map((opt) => (
                <Button
                  key={opt}
                  type="button"
                  size="xs"
                  variant={preset === opt ? 'default' : 'outline'}
                  className="font-mono"
                  onClick={() => {
                    setPreset(opt);
                    setErrorMsg(null);
                  }}
                >
                  {opt}
                </Button>
              ))}
            </div>
          </Field>

          {preset === 'custom' && (
            <Field>
              <FieldLabel htmlFor="new-env-custom-name">Custom Environment Name</FieldLabel>
              <Input
                id="new-env-custom-name"
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  setErrorMsg(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreateEnv();
                  }
                }}
                placeholder="e.g. qa, uat, preview"
                className="font-mono text-xs"
              />
            </Field>
          )}

          {errorMsg && <FieldError>{errorMsg}</FieldError>}
        </FieldGroup>
      </Modal>
    </>
  );
}
