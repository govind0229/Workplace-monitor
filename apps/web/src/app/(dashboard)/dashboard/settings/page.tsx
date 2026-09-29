"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Laptop, Monitor, Moon, Sun, Wifi, WifiOff } from "lucide-react";
import { API_BASE, apiJson, updateStoredUser } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useTheme, type ThemePreference } from "@/lib/theme";
import type { Profile } from "@/lib/types";
import { formatDate, titleCase } from "@/lib/format";
import { Avatar, Badge, Button, Card, CardBody, CardHeader, Field, Input, SegmentedControl } from "@/components/ui/primitives";
import { CardSkeleton, ErrorState, PageHeader } from "@/components/ui/states";

export default function SettingsPage() {
  const { preference, setPreference } = useTheme();
  const { data, error, status, loading, refresh, updatedAt } = useApi<{ user: Profile }>("/api/auth/me");
  const profile = data?.user ?? null;

  return (
    <>
      <PageHeader title="Settings" description="Your profile, appearance, and connection details" />

      <div className="grid gap-4 lg:grid-cols-[1fr_360px] max-w-5xl">
        <div className="space-y-4">
          {loading && !profile ? (
            <CardSkeleton lines={6} />
          ) : error && !profile ? (
            <ErrorState message={error} status={status} onRetry={refresh} />
          ) : profile ? (
            <ProfileForm key={updatedAt ?? 0} profile={profile} onSaved={refresh} />
          ) : null}

          <Card>
            <CardHeader title="Appearance" description="Theme follows your system unless you pick one" />
            <CardBody>
              <SegmentedControl<ThemePreference>
                value={preference}
                onChange={setPreference}
                options={[
                  { value: "light", label: <span className="inline-flex items-center gap-1.5"><Sun className="w-3.5 h-3.5" /> Light</span> },
                  { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Moon className="w-3.5 h-3.5" /> Dark</span> },
                  { value: "system", label: <span className="inline-flex items-center gap-1.5"><Monitor className="w-3.5 h-3.5" /> System</span> },
                ]}
              />
            </CardBody>
          </Card>
        </div>

        <div className="space-y-4">
          <ConnectionCard />
          {profile && (
            <Card>
              <CardHeader title="Account" />
              <CardBody>
                <dl className="text-sm space-y-2.5">
                  <Row label="Status" value={titleCase(profile.status)} />
                  <Row label="Member since" value={formatDate(profile.createdAt)} />
                  <Row label="Last seen" value={formatDate(profile.lastSeen, true)} />
                  <Row label="Company ID" value={<code className="text-[11px] font-mono text-muted break-all">{profile.companyId}</code>} />
                </dl>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Desktop agent" />
            <CardBody className="text-sm text-fg-2 space-y-2">
              <p className="flex items-start gap-2">
                <Laptop className="w-4 h-4 mt-0.5 text-muted shrink-0" />
                Sign in to the Oozee desktop app with the same email to start syncing your activity.
              </p>
              <p className="text-xs text-muted">
                In the app, set <span className="font-mono">Settings → Cloud API URL</span> to{" "}
                <span className="font-mono text-fg-2">{API_BASE}</span>.
              </p>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

function ProfileForm({ profile, onSaved }: { profile: Profile; onSaved: () => void }) {
  const [name, setName] = useState(profile.name);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl || "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const dirty = name.trim() !== profile.name || (avatarUrl.trim() || "") !== (profile.avatarUrl || "") || password.length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (password && password !== confirm) {
      setSaveError("Passwords do not match");
      return;
    }
    if (password && password.length < 8) {
      setSaveError("Password must be at least 8 characters");
      return;
    }
    setSaving(true);
    try {
      const body: Record<string, string | null> = {};
      if (name.trim() !== profile.name) body.name = name.trim();
      if ((avatarUrl.trim() || "") !== (profile.avatarUrl || "")) body.avatarUrl = avatarUrl.trim() || null;
      if (password) body.password = password;
      const res = await apiJson<{ user: { name: string } }>("/api/profile", { method: "PUT", body: JSON.stringify(body) });
      updateStoredUser({ name: res.user.name });
      setPassword("");
      setConfirm("");
      setSaved(true);
      onSaved();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader
          title="Profile"
          description="How you appear to your team"
          action={
            <Button type="submit" size="sm" loading={saving} disabled={!dirty || saving}>
              {saved && !dirty ? <Check className="w-3.5 h-3.5" /> : null}
              {saved && !dirty ? "Saved" : "Save"}
            </Button>
          }
        />
        <CardBody className="space-y-5">
          <div className="flex items-center gap-4">
            <Avatar name={name || profile.name} src={avatarUrl || null} size={56} />
            <div className="min-w-0">
              <div className="font-medium truncate">{profile.name}</div>
              <div className="text-xs text-muted truncate">{profile.email}</div>
              <div className="mt-1.5 flex gap-1.5">
                <Badge tone={profile.role === "ADMIN" ? "brand" : "neutral"}>{titleCase(profile.role)}</Badge>
                {profile.company && <Badge tone="neutral">{profile.company.name}</Badge>}
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name" htmlFor="name">
              <Input id="name" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
            </Field>
            <Field label="Avatar URL" htmlFor="avatar" hint="Optional image link">
              <Input id="avatar" type="url" value={avatarUrl} onChange={(e) => { setAvatarUrl(e.target.value); setSaved(false); }} placeholder="https://…" />
            </Field>
          </div>

          <div className="border-t border-border pt-5 grid gap-4 sm:grid-cols-2">
            <Field label="New password" htmlFor="pw" hint="Leave blank to keep your current password">
              <Input id="pw" type="password" autoComplete="new-password" value={password} onChange={(e) => { setPassword(e.target.value); setSaved(false); }} />
            </Field>
            <Field label="Confirm password" htmlFor="pw2">
              <Input id="pw2" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
          </div>

          {saveError && <ErrorState compact message={saveError} />}
        </CardBody>
      </Card>
    </form>
  );
}

function ConnectionCard() {
  const [state, setState] = useState<"checking" | "online" | "offline">("checking");
  const [latency, setLatency] = useState<number | null>(null);

  const check = useCallback(() => {
    const t0 = performance.now();
    fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(4000) })
      .then((r) => {
        setLatency(Math.round(performance.now() - t0));
        setState(r.ok ? "online" : "offline");
      })
      .catch(() => {
        setLatency(null);
        setState("offline");
      });
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  return (
    <Card>
      <CardHeader
        title="API connection"
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setState("checking");
              check();
            }}
            loading={state === "checking"}
          >
            Test
          </Button>
        }
      />
      <CardBody className="text-sm space-y-3">
        <div className="flex items-center gap-2">
          {state === "online" ? (
            <Badge tone="success" dot>Online{latency !== null ? ` · ${latency} ms` : ""}</Badge>
          ) : state === "offline" ? (
            <Badge tone="danger" dot>Unreachable</Badge>
          ) : (
            <Badge tone="neutral" dot>Checking…</Badge>
          )}
        </div>
        <p className="flex items-start gap-2 text-fg-2">
          {state === "offline" ? <WifiOff className="w-4 h-4 mt-0.5 text-danger shrink-0" /> : <Wifi className="w-4 h-4 mt-0.5 text-muted shrink-0" />}
          <span className="font-mono text-xs break-all">{API_BASE}</span>
        </p>
        <p className="text-xs text-muted">
          Change with <span className="font-mono">NEXT_PUBLIC_API_URL</span> in <span className="font-mono">apps/web/.env.local</span>.
        </p>
      </CardBody>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
