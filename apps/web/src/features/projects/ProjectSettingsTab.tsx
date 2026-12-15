import {
  useAddProjectEnvironment,
  useDeleteProject,
  useDeleteProjectEnvironment,
  useRenameProjectEnvironment,
  useUpdateProject,
} from '@/api/queries';
import type { ProjectEnvironmentItem, ProjectItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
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
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ArrowRightLeft, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

const ENV_PRESETS = ['production', 'staging', 'development', 'custom'] as const;
type EnvPreset = (typeof ENV_PRESETS)[number];

interface ProjectSettingsTabProps {
  project: ProjectItem;
  activeEnv: ProjectEnvironmentItem;
  onSelectEnvironment: (envName: string) => void;
  onProjectDeleted: () => void;
}

export function ProjectSettingsTab({
  project,
  activeEnv,
  onSelectEnvironment,
  onProjectDeleted,
}: ProjectSettingsTabProps) {
  const toast = useToast();
  const sudo = useSudoMode();

  const updateProject = useUpdateProject();
  const addEnv = useAddProjectEnvironment();
  const renameEnv = useRenameProjectEnvironment();
  const deleteEnv = useDeleteProjectEnvironment();
  const deleteProject = useDeleteProject();

  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);

  // Add environment modal
  const [addOpen, setAddOpen] = useState(false);
  const [addPreset, setAddPreset] = useState<EnvPreset>('staging');
  const [addCustom, setAddCustom] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  // Rename environment modal
  const [renameTarget, setRenameTarget] = useState<ProjectEnvironmentItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  // Delete dialogs
  const [deleteEnvTarget, setDeleteEnvTarget] = useState<ProjectEnvironmentItem | null>(null);
  const [deleteProjOpen, setDeleteProjOpen] = useState(false);

  useEffect(() => {
    setName(project.name);
    setDescription(project.description);
  }, [project.name, project.description]);

  const hasGeneralChanges =
    name.trim() !== project.name || description.trim() !== project.description;

  const handleSaveGeneral = () => {
    if (!name.trim()) return;
    updateProject.mutate(
      {
        slug: project.slug,
        input: { name: name.trim(), description: description.trim() },
      },
      {
        onSuccess: (updated) => {
          toast.push('Project Updated', `${updated.name} settings saved.`);
        },
      },
    );
  };

  const handleAddEnv = () => {
    const raw = addPreset === 'custom' ? addCustom : addPreset;
    const cleaned = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    if (!cleaned) {
      setAddError('Please enter an environment name.');
      return;
    }
    if (project.environments.some((e) => e.name.toLowerCase() === cleaned)) {
      setAddError(`Environment "${cleaned}" already exists in this project.`);
      return;
    }
    addEnv.mutate(
      { slug: project.slug, name: cleaned },
      {
        onSuccess: () => {
          toast.push('Environment Added', `${cleaned} created in ${project.name}.`);
          setAddOpen(false);
          setAddCustom('');
          setAddError(null);
        },
        onError: (err) => {
          setAddError(err instanceof Error ? err.message : 'Unable to add environment.');
        },
      },
    );
  };

  const handleRenameEnv = () => {
    if (!renameTarget) return;
    const cleaned = renameValue
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    if (!cleaned) {
      setRenameError('Environment name is required.');
      return;
    }
    if (
      project.environments.some((e) => e.id !== renameTarget.id && e.name.toLowerCase() === cleaned)
    ) {
      setRenameError(`Environment "${cleaned}" already exists in this project.`);
      return;
    }

    const wasActive = renameTarget.id === activeEnv.id;
    renameEnv.mutate(
      { slug: project.slug, envId: renameTarget.id, newName: cleaned },
      {
        onSuccess: () => {
          toast.push(
            'Environment Renamed',
            `${renameTarget.name} renamed to ${cleaned}. Existing applications and deployment history remain unchanged.`,
          );
          setRenameTarget(null);
          setRenameError(null);
          if (wasActive) {
            onSelectEnvironment(cleaned);
          }
        },
        onError: (err) => {
          setRenameError(err instanceof Error ? err.message : 'Unable to rename environment.');
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader>
          <CardTitle>General Information</CardTitle>
          <CardDescription>Update the display name and summary for this project.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="settings-proj-name">Project Name</FieldLabel>
              <Input
                id="settings-proj-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-proj-desc">Description</FieldLabel>
              <Textarea
                id="settings-proj-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the services and purpose of this project..."
              />
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex justify-end">
          <Button
            variant="default"
            size="sm"
            disabled={!hasGeneralChanges || !name.trim() || updateProject.isPending}
            onClick={handleSaveGeneral}
          >
            Save Changes
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="inline-flex items-center gap-2">
            <Layers className="size-4 text-brand" />
            <span>Project Environments</span>
          </CardTitle>
          <CardDescription>
            Switch between isolated environments or rename an environment label (for example,
            staging to production). Renaming updates only the environment name and never alters
            existing application or deployment records.
          </CardDescription>
          <CardAction>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setAddPreset('staging');
                setAddCustom('');
                setAddError(null);
                setAddOpen(true);
              }}
            >
              <Plus data-icon="inline-start" />
              <span>New Environment</span>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {project.environments.map((envItem) => {
            const isCurrent = envItem.id === activeEnv.id;
            return (
              <div
                key={envItem.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-medium text-foreground">
                    {envItem.name}
                  </span>
                  {isCurrent && (
                    <Badge variant="secondary" className="text-[10px]">
                      Active
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!isCurrent && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onSelectEnvironment(envItem.name)}
                    >
                      <ArrowRightLeft data-icon="inline-start" />
                      <span>Switch</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRenameTarget(envItem);
                      setRenameValue(envItem.name);
                      setRenameError(null);
                    }}
                  >
                    <Pencil data-icon="inline-start" />
                    <span>Rename</span>
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="destructive"
                    disabled={project.environments.length <= 1}
                    title={
                      project.environments.length <= 1
                        ? 'A project must keep at least one environment'
                        : 'Delete environment'
                    }
                    onClick={() => setDeleteEnvTarget(envItem)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="text-destructive">Danger Zone</CardTitle>
          <CardDescription>
            Deleting this project removes its environments, applications, and domain routes from
            Dockhub. Protected by 15-minute Sudo confirmation.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button variant="destructive" size="sm" onClick={() => setDeleteProjOpen(true)}>
            <Trash2 data-icon="inline-start" />
            <span>Delete Project</span>
          </Button>
        </CardFooter>
      </Card>

      <Modal
        open={addOpen}
        size="md"
        title="New Environment"
        description={`Add a new environment inside ${project.name}.`}
        onClose={() => setAddOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" disabled={addEnv.isPending} onClick={handleAddEnv}>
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
                  variant={addPreset === opt ? 'default' : 'outline'}
                  className="font-mono"
                  onClick={() => {
                    setAddPreset(opt);
                    setAddError(null);
                  }}
                >
                  {opt}
                </Button>
              ))}
            </div>
          </Field>
          {addPreset === 'custom' && (
            <Field>
              <FieldLabel htmlFor="settings-add-env-custom">Custom Environment Name</FieldLabel>
              <Input
                id="settings-add-env-custom"
                value={addCustom}
                onChange={(e) => {
                  setAddCustom(e.target.value);
                  setAddError(null);
                }}
                placeholder="e.g. qa, uat"
                className="font-mono text-xs"
              />
            </Field>
          )}
          {addError && <FieldError>{addError}</FieldError>}
        </FieldGroup>
      </Modal>

      <Modal
        open={renameTarget !== null}
        size="md"
        title={`Rename environment "${renameTarget?.name ?? ''}"`}
        description="Only the environment name will change. Existing applications and historical deployments remain unchanged."
        onClose={() => setRenameTarget(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button variant="default" disabled={renameEnv.isPending} onClick={handleRenameEnv}>
              Save Name
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="rename-env-input">New Environment Name</FieldLabel>
            <Input
              id="rename-env-input"
              value={renameValue}
              onChange={(e) => {
                setRenameValue(e.target.value);
                setRenameError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleRenameEnv();
                }
              }}
              placeholder="e.g. production"
              className="font-mono text-xs"
            />
          </Field>
          {renameError && <FieldError>{renameError}</FieldError>}
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteEnvTarget !== null}
        title={`Delete environment ${deleteEnvTarget?.name ?? ''}?`}
        description="Removes this environment and all applications inside it."
        confirmPhrase={deleteEnvTarget?.name ?? ''}
        onCancel={() => setDeleteEnvTarget(null)}
        onConfirm={() => {
          const target = deleteEnvTarget;
          setDeleteEnvTarget(null);
          if (!target) return;
          deleteEnv.mutate(
            { slug: project.slug, envId: target.id },
            {
              onSuccess: (updated) => {
                toast.push('Environment Deleted', target.name);
                if (target.id === activeEnv.id && updated.environments[0]) {
                  onSelectEnvironment(updated.environments[0].name);
                }
              },
              onError: (err) => {
                toast.push(
                  'Unable to Delete Environment',
                  err instanceof Error ? err.message : 'Failed to delete environment.',
                  'error',
                );
              },
            },
          );
        }}
      />

      <ConfirmDestructiveDialog
        open={deleteProjOpen}
        title={`Delete project ${project.name}?`}
        description="This permanently removes the project, its environments, applications, and associated routes."
        confirmPhrase={project.name}
        confirmLabel="Delete Project"
        onCancel={() => setDeleteProjOpen(false)}
        onConfirm={() => {
          setDeleteProjOpen(false);
          sudo.requireSudo(`delete project "${project.name}"`, () => {
            deleteProject.mutate(project.slug, {
              onSuccess: () => {
                toast.push('Project Deleted', project.name);
                onProjectDeleted();
              },
              onError: (err) => {
                toast.push(
                  'Unable to Delete Project',
                  err instanceof Error ? err.message : 'Failed to delete project.',
                  'error',
                );
              },
            });
          });
        }}
      />
    </div>
  );
}
