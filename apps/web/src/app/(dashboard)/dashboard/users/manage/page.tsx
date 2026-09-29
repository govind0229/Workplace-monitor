"use client";

import { useCallback, useEffect, useState } from "react";
import { apiJson, useStoredUser, type Role } from "@/lib/api";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Avatar, Badge, Button, Card, Input, StatusBadge } from "@/components/ui/primitives";
import { EmptyState, PageHeader } from "@/components/ui/states";
import { ShieldOff, UserPlus, Users } from "lucide-react";

interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: string;
  avatarUrl?: string | null;
  createdAt: string;
}

const selectClass =
  "h-9 rounded-xl border border-border bg-surface px-3 text-sm text-fg w-full";

export default function ManageUsersPage() {
  const me = useStoredUser();
  const canManage = me?.role === "ADMIN" || me?.role === "MANAGER";
  const isAdmin = me?.role === "ADMIN";

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [reloadToken, setReloadToken] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // create form
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("EMPLOYEE");

  // per-row editing
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<Role>("EMPLOYEE");
  const [newPassword, setNewPassword] = useState("");

  const refresh = useCallback(() => setReloadToken((t) => t + 1), []);

  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    apiJson<{ users: ManagedUser[] }>("/api/admin/users")
      .then((data) => { if (!cancelled) { setUsers(data.users); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load users"); });
    return () => { cancelled = true; };
  }, [canManage, reloadToken]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiJson("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ name, email, password, role })
      });
      setName("");
      setEmail("");
      setPassword("");
      setRole("EMPLOYEE");
      setNotice("User created");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  }

  async function saveEdit(u: ManagedUser) {
    setBusyId(u.id);
    setError(null);
    try {
      await apiJson(`/api/admin/users/${u.id}`, {
        method: "PUT",
        body: JSON.stringify({ name: editName, role: editRole })
      });
      setEditId(null);
      setNotice("User updated");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleActive(u: ManagedUser) {
    setBusyId(u.id);
    setError(null);
    try {
      await apiJson(`/api/admin/users/${u.id}`, {
        method: "PUT",
        body: JSON.stringify({
          status: u.status === "inactive" ? "active" : "inactive"
        })
      });
      setNotice(u.status === "inactive" ? "User activated" : "User deactivated");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change status");
    } finally {
      setBusyId(null);
    }
  }

  async function resetPassword(u: ManagedUser) {
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters");
      return;
    }
    setBusyId(u.id);
    setError(null);
    try {
      await apiJson(`/api/admin/users/${u.id}/password`, {
        method: "PUT",
        body: JSON.stringify({ newPassword })
      });
      setNewPassword("");
      setNotice(`Password reset for ${u.email}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setBusyId(null);
    }
  }

  if (!me) {
    return (
      <>
        <PageHeader title="Manage Users" />
        <p className="text-sm text-muted">Loading…</p>
      </>
    );
  }
  if (!canManage) {
    return (
      <>
        <PageHeader title="Manage Users" />
        <EmptyState icon={ShieldOff} title="Not allowed" description="Only admins and managers can manage users." />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Manage Users"
        description={`${users.length} people in your organization`}
      />

      {error && (
        <div className="mb-4 rounded-xl border border-danger/30 bg-danger-soft/40 px-4 py-3 text-sm text-danger" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-fg" role="status">
          {notice}
        </div>
      )}

      <Card className="p-5 mb-4">
        <div className="flex items-center gap-2 mb-4">
          <span className="w-8 h-8 rounded-lg bg-brand-soft text-brand-soft-fg flex items-center justify-center">
            <UserPlus className="w-4 h-4" />
          </span>
          <h2 className="text-sm font-semibold text-fg">Add new user / agent</h2>
        </div>
        <form onSubmit={createUser} className="grid gap-3 sm:grid-cols-2">
          <Input placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Input placeholder="Password (min 8 chars)" type="password"
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          <select className={selectClass} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="EMPLOYEE">Employee</option>
            {isAdmin && <option value="MANAGER">Manager</option>}
            {isAdmin && <option value="ADMIN">Admin</option>}
          </select>
          <div className="sm:col-span-2">
            <Button type="submit">Create user</Button>
          </div>
        </form>
      </Card>

      <Card>
        {users.length === 0 ? (
          <EmptyState icon={Users} title="No users found" description="Create the first user with the form above." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted text-left">
                <tr className="border-b border-border bg-surface-2/60">
                  <th className="px-5 py-3 font-medium">Person</th>
                  <th className="px-5 py-3 font-medium">Role</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((u) => {
                  const self = u.email === me.email;
                  const editable = isAdmin || u.role === "EMPLOYEE";
                  const busy = busyId === u.id;
                  return (
                    <tr key={u.id} className="transition-colors hover:bg-surface-2/60">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={u.name} src={u.avatarUrl} size={34} status={u.status === "inactive" ? "offline" : "active"} />
                          <div className="min-w-0">
                            {editId === u.id ? (
                              <Input className="h-8 text-sm" value={editName}
                                onChange={(e) => setEditName(e.target.value)} />
                            ) : (
                              <>
                                <div className="font-medium truncate">
                                  {u.name}{self && <span className="text-muted font-normal"> (you)</span>}
                                </div>
                                <div className="text-xs text-muted truncate">{u.email}</div>
                              </>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        {editId === u.id && isAdmin && !self ? (
                          <select className={cn(selectClass, "h-8 w-auto")} value={editRole}
                            onChange={(e) => setEditRole(e.target.value as Role)}>
                            <option value="EMPLOYEE">Employee</option>
                            <option value="MANAGER">Manager</option>
                            <option value="ADMIN">Admin</option>
                          </select>
                        ) : (
                          <Badge tone={u.role === "ADMIN" ? "brand" : "neutral"}>{titleCase(u.role)}</Badge>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        {u.status === "inactive"
                          ? <Badge tone="neutral" dot>Inactive</Badge>
                          : <Badge tone="success" dot>Active</Badge>}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {editId === u.id ? (
                            <>
                              <Button size="sm" loading={busy} onClick={() => void saveEdit(u)}>Save</Button>
                              <Button size="sm" variant="secondary" onClick={() => setEditId(null)}>Cancel</Button>
                            </>
                          ) : (
                            editable && (
                              <Button size="sm" variant="secondary" onClick={() => {
                                setEditId(u.id);
                                setEditName(u.name);
                                setEditRole(u.role);
                              }}>Edit</Button>
                            )
                          )}
                          {!self && (
                            <Button size="sm" variant="secondary" loading={busy} onClick={() => void toggleActive(u)}>
                              {u.status === "inactive" ? "Activate" : "Deactivate"}
                            </Button>
                          )}
                          {editable && (
                            <div className="flex items-center gap-1.5">
                              <Input className="h-8 w-36 text-xs" type="password"
                                placeholder="New password" value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)} />
                              <Button size="sm" variant="secondary" loading={busy}
                                onClick={() => void resetPassword(u)}>Reset</Button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
