"use client";

import React, { useState } from "react";
import { LogOut, Lock, Mail, Building2, Calendar, Clock } from "lucide-react";
import { clearSession, apiJson, updateStoredUser } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useRouter } from "next/navigation";
import type { Profile } from "@/lib/types";
import { formatDate, titleCase } from "@/lib/format";
import { Avatar, Badge, Button, Card, CardBody, CardHeader, Field, Input } from "@/components/ui/primitives";
import { CardSkeleton, ErrorState, PageHeader } from "@/components/ui/states";

export default function ProfilePage() {
  const { data, error, status, loading, refresh } = useApi<{ user: Profile }>("/api/auth/me");
  const profile = data?.user ?? null;
  const router = useRouter();

  return (
    <>
      <PageHeader title="Profile" description="Manage your personal information and account settings" />

      <div className="grid gap-4 lg:grid-cols-[1fr_360px] max-w-5xl">
        <div className="space-y-4">
          {loading && !profile ? (
            <CardSkeleton lines={6} />
          ) : error && !profile ? (
            <ErrorState message={error} status={status} onRetry={refresh} />
          ) : profile ? (
            <>
              <ProfileEditForm profile={profile} onSaved={refresh} />
              <PasswordChangeForm />
            </>
          ) : null}
        </div>

        <div className="space-y-4">
          {profile && (
            <>
              <Card>
                <CardHeader title="Account Info" />
                <CardBody>
                  <dl className="text-sm space-y-3">
                    <InfoRow icon={Mail} label="Email" value={profile.email} />
                    <InfoRow icon={Building2} label="Company" value={profile.companyId} mono />
                    <InfoRow icon={Clock} label="Member since" value={formatDate(profile.createdAt)} />
                    <InfoRow icon={Calendar} label="Last seen" value={formatDate(profile.lastSeen, true)} />
                  </dl>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Role & Status" />
                <CardBody>
                  <dl className="text-sm space-y-2.5">
                    <div className="flex justify-between items-center">
                      <dt className="text-muted">Role</dt>
                      <dd>
                        <Badge tone={profile.role === "ADMIN" ? "brand" : "neutral"}>
                          {titleCase(profile.role)}
                        </Badge>
                      </dd>
                    </div>
                    <div className="flex justify-between items-center">
                      <dt className="text-muted">Status</dt>
                      <dd>
                        <Badge tone={profile.status === "active" ? "success" : "neutral"} dot>
                          {titleCase(profile.status)}
                        </Badge>
                      </dd>
                    </div>
                  </dl>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Session" />
                <CardBody>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      clearSession();
                      router.replace("/login");
                    }}
                    className="w-full text-danger hover:bg-danger-soft hover:border-danger/30"
                  >
                    <LogOut className="w-4 h-4" />
                    Sign out
                  </Button>
                </CardBody>
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function ProfileEditForm({ profile, onSaved }: { profile: Profile; onSaved: () => void }) {
  const [name, setName] = useState(profile.name);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl || "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const dirty = name.trim() !== profile.name || (avatarUrl.trim() || "") !== (profile.avatarUrl || "");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaving(true);
    try {
      const body: Record<string, string | null> = {};
      if (name.trim() !== profile.name) body.name = name.trim();
      if ((avatarUrl.trim() || "") !== (profile.avatarUrl || "")) body.avatarUrl = avatarUrl.trim() || null;

      const res = await apiJson<{ user: { name: string; avatarUrl?: string | null } }>("/api/profile", {
        method: "PUT",
        body: JSON.stringify(body),
      });
      updateStoredUser({ name: res.user.name, avatarUrl: res.user.avatarUrl ?? null });
      setSaved(true);
      onSaved();
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader title="Personal Information" description="Update your name and profile picture" />
        <CardBody className="space-y-4">
          <div className="flex items-start gap-4">
            <Avatar name={name} src={avatarUrl || undefined} size={64} />
            <div className="flex-1 space-y-2">
              <Field label="Display Name" htmlFor="name">
                <Input
                  id="name"
                  placeholder="Your name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                />
              </Field>
              <p className="text-xs text-muted">Your name appears on dashboards and reports</p>
            </div>
          </div>

          <Field label="Avatar URL" htmlFor="avatar" hint="Link to your profile picture (HTTPS)">
            <Input
              id="avatar"
              type="url"
              placeholder="https://example.com/avatar.jpg"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              autoComplete="off"
            />
          </Field>

          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={!dirty || saving} loading={saving}>
              Save Changes
            </Button>
            {saved && <Badge tone="success" dot>Saved</Badge>}
          </div>

          {saveError && <ErrorState compact message={saveError} />}
        </CardBody>
      </Card>
    </form>
  );
}

function PasswordChangeForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);

    if (password !== confirm) {
      setSaveError("Passwords do not match");
      return;
    }
    if (password.length < 8) {
      setSaveError("Password must be at least 8 characters");
      return;
    }

    setSaving(true);
    try {
      await apiJson("/api/profile", {
        method: "PUT",
        body: JSON.stringify({ password }),
      });
      setPassword("");
      setConfirm("");
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader title="Password" description="Change your account password" />
        <CardBody className="space-y-4">
          <Field label="New Password" htmlFor="pw1" hint="At least 8 characters">
            <Input
              id="pw1"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </Field>

          <Field label="Confirm Password" htmlFor="pw2">
            <Input
              id="pw2"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="••••••••"
            />
          </Field>

          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={!password || saving} loading={saving}>
              <Lock className="w-4 h-4" />
              Update Password
            </Button>
            {saved && <Badge tone="success" dot>Updated</Badge>}
          </div>

          {saveError && <ErrorState compact message={saveError} />}
        </CardBody>
      </Card>
    </form>
  );
}

function InfoRow({
  icon: Icon,
  label,
  value,
  mono = false,
}: {
  icon: React.ComponentType<{ className: string }>;
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-muted">
        <Icon className="w-4 h-4" />
        <span>{label}</span>
      </div>
      <span className={`text-right text-fg ${mono ? "font-mono text-[11px]" : ""}`}>
        {mono ? <code className="text-fg-2">{value}</code> : value}
      </span>
    </div>
  );
}
