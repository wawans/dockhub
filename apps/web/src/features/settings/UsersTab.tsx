import { useCreateUser, useDeleteUser, useRoles, useUpdateUser, useUsers } from '@/api/queries';
import type { UserAccountItem } from '@/api/types';
import { ConfirmDestructiveDialog } from '@/components/patterns/ConfirmDestructiveDialog';
import { Modal } from '@/components/patterns/ModalDialog';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { type ColumnDef, ResponsiveDataTable } from '@/components/patterns/ResponsiveDataTable';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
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
import { Pencil, Trash2, UserPlus } from 'lucide-react';
import { useState } from 'react';

export function UsersTab() {
  const toast = useToast();
  const { data: users = [] } = useUsers();
  const { data: roles = [] } = useRoles();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const deleteUser = useDeleteUser();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserAccountItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserAccountItem | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [role, setRole] = useState('Developer');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setEmail('');
    setPassword('');
    setPasswordConfirm('');
    setRole(roles.find((r) => r.slug === 'developer')?.name ?? roles[0]?.name ?? 'Developer');
    setIsSuperAdmin(false);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEdit = (u: UserAccountItem) => {
    setEditing(u);
    setName(u.name);
    setEmail(u.email);
    setPassword('');
    setPasswordConfirm('');
    setRole(u.role);
    setIsSuperAdmin(u.isSuperAdmin);
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!name.trim() || !email.trim()) {
      setErrorMsg('Full name and email address are required.');
      return;
    }

    const passwordProvided = password.length > 0 || passwordConfirm.length > 0;
    if (!editing && !passwordProvided) {
      setErrorMsg('Password is required when creating a new user.');
      return;
    }
    if (passwordProvided) {
      if (password.length < 8) {
        setErrorMsg('Password must be at least 8 characters long.');
        return;
      }
      if (password !== passwordConfirm) {
        setErrorMsg('Password and password confirmation do not match.');
        return;
      }
    }

    setErrorMsg(null);

    if (editing) {
      updateUser.mutate(
        {
          id: editing.id,
          input: {
            name: name.trim(),
            email: email.trim(),
            password: password || undefined,
            role,
            isSuperAdmin,
          },
        },
        {
          onSuccess: () => {
            toast.push('User Updated', email.trim());
            setModalOpen(false);
          },
        },
      );
      return;
    }

    createUser.mutate(
      {
        name: name.trim(),
        email: email.trim(),
        password,
        role,
        isSuperAdmin,
      },
      {
        onSuccess: () => {
          toast.push('User Created', `${name.trim()} (${email.trim()})`);
          setModalOpen(false);
        },
      },
    );
  };

  const columns: ColumnDef<UserAccountItem>[] = [
    {
      key: 'user',
      header: 'User',
      cell: (u) => (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <span>{u.name}</span>
            {u.isSuperAdmin && (
              <Badge variant="secondary" className="font-mono text-[10px]">
                Super Admin
              </Badge>
            )}
          </div>
          <span className="font-mono text-xs text-muted-foreground">{u.email}</span>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Workspace Role',
      cell: (u) => <Badge variant="outline">{u.role}</Badge>,
    },
    {
      key: '2fa',
      header: '2FA',
      hideBelowXl: true,
      cell: (u) => (
        <StatusBadge
          status={u.twoFactorEnabled ? 'verified' : 'stopped'}
          label={u.twoFactorEnabled ? 'Enabled' : 'Disabled'}
        />
      ),
    },
    {
      key: 'lastLogin',
      header: 'Last Login',
      hideBelowXl: true,
      cell: (u) => <span className="font-mono text-xs text-muted-foreground">{u.lastLoginAt}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (u) => (
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={() => openEdit(u)}>
            <Pencil data-icon="inline-start" />
            <span>Edit</span>
          </Button>
          <Button
            size="icon-sm"
            variant="destructive"
            disabled={u.isSuperAdmin}
            title={u.isSuperAdmin ? 'Revoke Super Admin before deleting' : 'Delete user'}
            onClick={() => setDeleteTarget(u)}
          >
            <Trash2 />
          </Button>
        </div>
      ),
    },
  ];

  const passwordInvalid = Boolean(errorMsg?.toLowerCase().includes('password'));

  return (
    <>
      <ResponsiveDataTable
        title="Workspace Users"
        headerAction={
          <Button variant="default" size="sm" onClick={openCreate}>
            <UserPlus data-icon="inline-start" />
            <span>Add User</span>
          </Button>
        }
        rows={users}
        rowKey={(u) => u.id}
        columns={columns}
        renderMobileCard={(u) => (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium text-sm">
                  <span className="truncate">{u.name}</span>
                  {u.isSuperAdmin && (
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      Super Admin
                    </Badge>
                  )}
                </div>
                <div className="truncate font-mono text-xs text-muted-foreground">{u.email}</div>
              </div>
              <Badge variant="outline">{u.role}</Badge>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => openEdit(u)}>
                <Pencil data-icon="inline-start" />
                <span>Edit</span>
              </Button>
              {!u.isSuperAdmin && (
                <Button size="sm" variant="destructive" onClick={() => setDeleteTarget(u)}>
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
        title={editing ? `Edit User — ${editing.name}` : 'Add New User'}
        description="Manage user accounts, passwords, and workspace roles."
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="default" onClick={handleSave}>
              {editing ? 'Save User' : 'Create User'}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="user-name">Full Name</FieldLabel>
            <Input
              id="user-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Nadia Kusuma"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="user-email">Email Address</FieldLabel>
            <Input
              id="user-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@example.com"
              className="font-mono"
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field data-invalid={passwordInvalid || undefined}>
              <FieldLabel htmlFor="user-password">
                {editing ? 'New Password (Optional)' : 'Password'}
              </FieldLabel>
              <PasswordInput
                id="user-password"
                value={password}
                aria-invalid={passwordInvalid || undefined}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={editing ? 'Leave blank to keep current' : 'Min 8 characters'}
              />
            </Field>
            <Field data-invalid={passwordInvalid || undefined}>
              <FieldLabel htmlFor="user-password-confirm">Confirm Password</FieldLabel>
              <PasswordInput
                id="user-password-confirm"
                value={passwordConfirm}
                aria-invalid={passwordInvalid || undefined}
                onChange={(e) => setPasswordConfirm(e.target.value)}
                placeholder="Re-enter password"
              />
            </Field>
          </div>
          {errorMsg && <FieldError>{errorMsg}</FieldError>}

          <Field>
            <FieldLabel>Workspace Role</FieldLabel>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {roles.map((r) => (
                    <SelectItem key={r.id} value={r.name}>
                      {r.name}
                      {!r.isSystem ? ' (Custom)' : ''}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field orientation="horizontal" className="rounded-lg border border-border p-3">
            <FieldContent>
              <FieldLabel htmlFor="user-superadmin">Instance Super Admin</FieldLabel>
              <FieldDescription>
                Grants full control across all workspaces, server nodes, and system updates.
              </FieldDescription>
            </FieldContent>
            <Switch id="user-superadmin" checked={isSuperAdmin} onCheckedChange={setIsSuperAdmin} />
          </Field>
        </FieldGroup>
      </Modal>

      <ConfirmDestructiveDialog
        open={deleteTarget !== null}
        title={`Delete user ${deleteTarget?.email ?? ''}?`}
        description="Revokes all active sessions and API tokens for this user account."
        confirmPhrase={deleteTarget?.email ?? ''}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteUser.mutate(deleteTarget.id);
            toast.push('User Deleted', deleteTarget.email);
          }
          setDeleteTarget(null);
        }}
      />
    </>
  );
}
