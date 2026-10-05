"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Laptop, Monitor, Moon, Sun, Wifi, WifiOff } from "lucide-react";
import { API_BASE } from "@/lib/api";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { Badge, Button, Card, CardBody, CardHeader, SegmentedControl } from "@/components/ui/primitives";
import { PageHeader } from "@/components/ui/states";

export default function SettingsPage() {
  const { preference, setPreference } = useTheme();

  return (
    <>
      <PageHeader title="Settings" description="Appearance and connection details" />

      <div className="grid gap-4 lg:grid-cols-[1fr_360px] max-w-5xl">
        <div className="space-y-4">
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
