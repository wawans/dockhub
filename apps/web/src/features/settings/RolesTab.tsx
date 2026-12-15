import {
  useCreateRole,
  useDeleteRole,
  usePermissions,
  useRoles,
  useUpdateRole,
} from '@/api/queries';
import type { RoleItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { useSudoMode } from '@/components/patterns/SudoMode';
import { useToast } from '@/components/patterns/useToast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AlertCircle, Copy, Eye, Pencil, Plus, Shield, Trash2 } from 'lucide-react';
import { useState } from 'react';

export function RolesTab() {
  const toast = useToast();
  const sudo = useSudoMode();
  const { data: roles = [] } = useRoles();
  const { data: permissionGroups = [] } = usePermissions();
  const createRole = useCreateRole();
  const updateRole = useUpdateRole();
  const deleteRole = useDeleteRole();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RoleItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RoleItem | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const allPermissions = permissionGroups.flatMap((g) => g.items);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setFormError(null);
    const defaults = ['projects.read', 'nodes.read'].filter(
      (p) => allPermissions.length === 0 || allPermissions.includes(p),
    );
    setSelectedPerms(defaults.length > 0 ? defaults : allPermissions.slice(0, 2));
    setModalOpen(true);
  };

  const openEditOrView = (role: RoleItem) => {
    setEditing(role);
    setName(role.name);
    setDescription(role.description);
    setFormError(null);
    setSelectedPerms(role.permissions.includes('*') ? allPermissions : role.permissions);
    setModalOpen(true);
  };

  const openDuplicate = (role: RoleItem) => {
    setEditing(null);
    setName(`${role.name} Copy`);
    setDescription(role.description);
    setFormError(null);
    setSelectedPerms(role.permissions.includes('*') ? allPermissions : [...role.permissions]);
    setModalOpen(true);
  };

  const togglePerm = (perm: string) => {
    setFormError(null);
    setSelectedPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm],
    );
  };

  const toggleGroup = (items: string[]) => {
    setFormError(null);
    const allSelected = items.every((p) => selectedPerms.includes(p));
    if (allSelected) {
      setSelectedPerms((prev) => prev.filter((p) => !items.includes(p)));
    } else {
      setSelectedPerms((prev) => Array.from(new Set([...prev, ...items])));
    }
  };

  const handleSave = () => {
    if (editing?.isSystem) return;
    if (!name.trim()) {
      setFormError('Role name is required.');
      return;
    }

    const validPerms =
      allPermissions.length > 0
        ? selectedPerms.filter((p) => allPermissions.includes(p))
        : selectedPerms;
    if (validPerms.length === 0) {
      setFormError('Select at least one permission for this role.');
      return;
    }

    setFormError(null);
    const payload = {
      name: name.trim(),
      description: description.trim() || 'Custom workspace role',
      permissions: validPerms,
    };

    sudo.requireSudo(
      editing ? `update workspace role "${payload.name}"` : `create custom role "${payload.name}"`,
      () => {
        if (editing) {
          updateRole.mutate(
            { id: editing.id, input: payload },
            {
              onSuccess: () => {
                toast.push(
                  'Role Updated',
                  `Saved ${payload.permissions.length} permissions for ${payload.name}.`,
                );
                setModalOpen(false);
              },
              onError: (err) => {
                const msg = err instanceof Error ? err.message : 'Unable to update role.';
                setFormError(msg);
                toast.push('Role Update Failed', msg, 'error');
              },
            },
          );
          return;
        }

        createRole.mutate(payload, {
          onSuccess: (created) => {
            toast.push(
              'Custom Role Created',
              `${created.name} created with ${created.permissions.length} permissions.`,
            );
            setModalOpen(false);
          },
          onError: (err) => {
            const msg = err instanceof Error ? err.message : 'Unable to create custom role.';
            setFormError(msg);
            toast.push('Role Creation Failed', msg, 'error');
          },
        });
      },
    );
  };

  const columns: ColumnDef<RoleItem>[] = [
    {
      key: 'name',
      header: 'Role',
      cell: (r) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Shield className="size-3.5 text-brand" />
            <span className="font-medium text-foreground">{r.name}</span>
            <Badge variant={r.isSystem ? 'outline' : 'secondary'} className="font-mono text-[10px]">
              {r.isSystem ? 'System' : 'Custom'}
            </Badge>
          </div>
          <span className="text-xs text-muted-foreground">{r.description}</span>
        </div>
      ),
    },
    {
      key: 'permissions',
      header: 'Permissions',
      cell: (r) => (
        <Badge variant="secondary" className="font-mono tabular-nums">
          {r.permissions.includes('*') ? 'All (*)' : `${r.permissions.length} permissions`}
        </Badge>
      ),
    },
    {
      key: 'members',
      header: 'Users',
      hideBelowXl: true,
      cell: (r) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {r.membersCount} assigned
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (r) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => openEditOrView(r)}>
            {r.isSystem ? (
              <>
                <Eye data-icon="inline-start" />
                <span>View</span>
              </>
            ) : (
              <>
                <Pencil data-icon="inline-start" />
                <span>Edit</span>
              </>
            )}
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            title="Duplicate as custom role"
            onClick={() => openDuplicate(r)}
          >
            <Copy />
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={r.isSystem}
            title={r.isSystem ? 'System preset role cannot be deleted' : 'Delete role'}
            onClick={() => setDeleteTarget(r)}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  const isReadOnlySystem = Boolean(editing?.isSystem);

  return (
    <>
      <ResponsiveDataTable
        title="Workspace Roles & Permissions"
        headerAction={
          <Button variant="default" size="sm" onClick={openCreate}>
            <Plus data-icon="inline-start" />
            <span>New Custom Role</span>
          </Button>
        }
        rows={roles}
        rowKey={(r) => r.id}
        columns={columns}
        renderMobileCard={(r) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-sm">{r.name}</span>
                <Badge variant={r.isSystem ? 'outline' : 'secondary'} className="text-[10px]">
                  {r.isSystem ? 'System' : 'Custom'}
                </Badge>
              </div>
              <Badge variant="secondary" className="font-mono text-[11px]">
                {r.permissions.includes('*') ? 'All (*)' : `${r.permissions.length} perms`}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{r.description}</p>
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => openEditOrView(r)}>
                {r.isSystem ? 'View' : 'Edit'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => openDuplicate(r)}>
                Duplicate
              </Button>
              {!r.isSystem && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(r)}>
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
        title={
          isReadOnlySystem
            ? `System Role — ${editing?.name}`
            : editing
              ? `Edit Role — ${editing.name}`
              : 'Create Custom Role'
        }
        description={
          isReadOnlySystem
            ? 'Built-in system preset roles are immutable. Duplicate this role to customize permissions.'
            : 'Choose what members with this role can view and manage in this workspace.'
        }
        onClose={() => setModalOpen(false)}
        footer={
          isReadOnlySystem ? (
            <>
              <Button variant="outline" onClick={() => setModalOpen(false)}>
                Close
              </Button>
              {editing && (
                <Button variant="default" onClick={() => openDuplicate(editing)}>
                  <Copy data-icon="inline-start" />
                  <span>Duplicate as Custom Role</span>
                </Button>
              )}
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={createRole.isPending || updateRole.isPending}
                onClick={handleSave}
              >
                {createRole.isPending || updateRole.isPending
                  ? 'Saving...'
                  : editing
                    ? 'Save Role'
                    : 'Create Role'}
              </Button>
            </>
          )
        }
      >
        <FieldGroup>
          {formError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle className="text-xs">Unable to Save Role</AlertTitle>
              <AlertDescription className="text-xs">{formError}</AlertDescription>
            </Alert>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="role-name">Role Name</FieldLabel>
              <Input
                id="role-name"
                value={name}
                disabled={isReadOnlySystem}
                onChange={(e) => {
                  setName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="e.g. Staging Deployer"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="role-desc">Description</FieldLabel>
              <Input
                id="role-desc"
                value={description}
                disabled={isReadOnlySystem}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short summary of access scope"
              />
            </Field>
          </div>

          <Field>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel>Permission Matrix ({selectedPerms.length} selected)</FieldLabel>
              <FieldDescription>
                Selected permissions take effect immediately for assigned members.
              </FieldDescription>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {permissionGroups.map((grp) => {
                const allSelected = grp.items.every((p) => selectedPerms.includes(p));
                return (
                  <div
                    key={grp.group}
                    className="flex flex-col gap-2.5 rounded-lg border border-border bg-background p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {grp.group}
                      </span>
                      {!isReadOnlySystem && (
                        <Button size="xs" variant="ghost" onClick={() => toggleGroup(grp.items)}>
                          {allSelected ? 'Clear' : 'Select all'}
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-col gap-2">
                      {grp.items.map((perm) => {
                        const id = `perm-${perm}`;
                        return (
                          <div key={perm} className="flex items-center gap-2">
                            <Checkbox
                              id={id}
                              checked={selectedPerms.includes(perm)}
                              disabled={isReadOnlySystem}
                              onCheckedChange={() => togglePerm(perm)}
                            />
                            <Label
                              htmlFor={id}
                              className="cursor-pointer font-mono text-xs font-normal"
                            >
                              {perm}
                            </Label>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete custom role ${deleteTarget?.name ?? ''}?`}
        description="Removes this custom role. Users assigned to it will need to be reassigned."
        confirmPhrase={deleteTarget?.name ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target) return;
          sudo.requireSudo(`delete workspace role "${target.name}"`, () => {
            deleteRole.mutate(target.id, {
              onSuccess: () => {
                toast.push('Role Deleted', target.name);
              },
              onError: (err) => {
                toast.push(
                  'Unable to Delete Role',
                  err instanceof Error ? err.message : 'Failed to delete custom role.',
                  'error',
                );
              },
            });
          });
        }}
      />
    </>
  );
}
