"use client";

import React, { useState } from "react";
import { Check, Coffee, Info, MapPin, ShieldCheck, Wifi } from "lucide-react";
import { apiJson, canEditPolicy } from "@/lib/api";
import { useSession } from "@/lib/session-context";
import { useApi } from "@/lib/use-api";
import type { PolicyResponse } from "@/lib/types";
import { Button, Card, CardBody, CardHeader, Field, Input, Switch } from "@/components/ui/primitives";
import { CardSkeleton, ErrorState, PageHeader } from "@/components/ui/states";

interface Form {
  breakIntervalMinutes: number;
  enforceScreenLock: boolean;
  activeHoursStart: string;
  activeHoursEnd: string;
  officeWifiSsid: string;
  officeLatitude: string;
  officeLongitude: string;
  officeGeofenceRadius: string;
}

function toForm(p: PolicyResponse): Form {
  return {
    breakIntervalMinutes: p.break_interval_minutes ?? 30,
    enforceScreenLock: Number(p.enforce_screen_lock) === 1,
    activeHoursStart: p.active_hours_start || "09:00",
    activeHoursEnd: p.active_hours_end || "18:00",
    officeWifiSsid: p.office_wifi_ssid || "",
    officeLatitude: p.office_latitude != null ? String(p.office_latitude) : "",
    officeLongitude: p.office_longitude != null ? String(p.office_longitude) : "",
    officeGeofenceRadius: p.office_geofence_radius != null ? String(p.office_geofence_radius) : "",
  };
}

export default function PoliciesPage() {
  const { user } = useSession();
  const editable = canEditPolicy(user.role);
  const { data, error, status, loading, refresh, updatedAt } = useApi<PolicyResponse>("/api/policies");

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Policies" />
        <div className="grid gap-4 lg:grid-cols-2 max-w-4xl">
          <CardSkeleton lines={4} />
          <CardSkeleton lines={4} />
        </div>
      </>
    );
  }
  if (error && !data) {
    return (
      <>
        <PageHeader title="Policies" />
        <ErrorState message={error} status={status} onRetry={refresh} />
      </>
    );
  }
  if (!data) return null;

  // Remount the form whenever fresh data arrives so local edits start from the server state.
  return <PolicyForm key={updatedAt ?? 0} initial={toForm(data)} editable={editable} onSaved={refresh} />;
}

function PolicyForm({ initial, editable, onSaved }: { initial: Form; editable: boolean; onSaved: () => void }) {
  const { metrics } = useSession();
  const [form, setForm] = useState<Form>(initial);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Form, string>>>({});

  const update = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setSaved(false);
  };

  const validate = (f: Form) => {
    const errs: Partial<Record<keyof Form, string>> = {};
    if (!(f.breakIntervalMinutes >= 5 && f.breakIntervalMinutes <= 240)) errs.breakIntervalMinutes = "Between 5 and 240 minutes";
    if (toMinutes(f.activeHoursEnd) <= toMinutes(f.activeHoursStart)) errs.activeHoursEnd = "End must be after start";
    const lat = f.officeLatitude.trim();
    const lng = f.officeLongitude.trim();
    const rad = f.officeGeofenceRadius.trim();
    if (lat && (isNaN(+lat) || Math.abs(+lat) > 90)) errs.officeLatitude = "Latitude must be between -90 and 90";
    if (lng && (isNaN(+lng) || Math.abs(+lng) > 180)) errs.officeLongitude = "Longitude must be between -180 and 180";
    if ((lat && !lng) || (!lat && lng)) errs.officeLongitude = "Provide both latitude and longitude";
    if (rad && (isNaN(+rad) || +rad < 20 || +rad > 5000)) errs.officeGeofenceRadius = "Radius between 20 and 5000 m";
    return errs;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validate(form);
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    setSaveError(null);
    try {
      await apiJson("/api/policies", {
        method: "PUT",
        body: JSON.stringify({
          breakIntervalMinutes: Number(form.breakIntervalMinutes),
          enforceScreenLock: form.enforceScreenLock ? 1 : 0,
          activeHoursStart: form.activeHoursStart,
          activeHoursEnd: form.activeHoursEnd,
          officeWifiSsid: form.officeWifiSsid.trim() || null,
          officeLatitude: form.officeLatitude.trim() || null,
          officeLongitude: form.officeLongitude.trim() || null,
          officeGeofenceRadius: form.officeGeofenceRadius.trim() || null,
        }),
      });
      setSaved(true);
      metrics.refresh();
      onSaved();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Policies"
        description="Company-wide tracking rules. Agents pick up changes on their next sync (within a minute)."
        actions={
          editable ? (
            <Button type="submit" form="policy-form" loading={saving} disabled={saving}>
              {saved ? <Check className="w-4 h-4" /> : null}
              {saved ? "Saved" : "Save changes"}
            </Button>
          ) : null
        }
      />

      {!editable && (
        <div className="mb-4 flex items-start gap-2 text-sm text-fg-2 bg-surface border border-border rounded-xl px-4 py-3 max-w-4xl">
          <Info className="w-4 h-4 mt-0.5 text-muted shrink-0" />
          You can view the policy, but only company admins can change it.
        </div>
      )}
      {saveError && (
        <div className="mb-4 max-w-4xl">
          <ErrorState compact message={saveError} />
        </div>
      )}

      <form id="policy-form" onSubmit={submit} className="grid gap-4 lg:grid-cols-2 max-w-4xl">
        <fieldset disabled={!editable} className="contents">
          <Card>
            <CardHeader title="Breaks & wellbeing" description="How the agent nudges people to step away" />
            <CardBody className="space-y-5">
              <Field
                label="Break reminder interval"
                htmlFor="breakInterval"
                hint="Minutes of continuous work before the agent prompts for a break."
                error={fieldErrors.breakIntervalMinutes}
              >
                <div className="relative w-40">
                  <Coffee className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-2 pointer-events-none" />
                  <Input
                    id="breakInterval"
                    type="number"
                    min={5}
                    max={240}
                    className="pl-9 pr-12 tabular"
                    value={form.breakIntervalMinutes}
                    onChange={(e) => update("breakIntervalMinutes", Number(e.target.value))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">min</span>
                </div>
              </Field>

              <div className="pt-4 border-t border-border">
                <Switch
                  checked={form.enforceScreenLock}
                  onChange={(v) => update("enforceScreenLock", v)}
                  disabled={!editable}
                  label="Enforce screen lock"
                  description="After repeated skipped breaks, the agent locks the screen to force a pause."
                />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Shift hours" description="Used for daily targets and to scope automatic tracking" />
            <CardBody>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Start" htmlFor="shiftStart">
                  <Input id="shiftStart" type="time" value={form.activeHoursStart} onChange={(e) => update("activeHoursStart", e.target.value)} />
                </Field>
                <Field label="End" htmlFor="shiftEnd" error={fieldErrors.activeHoursEnd}>
                  <Input id="shiftEnd" type="time" value={form.activeHoursEnd} onChange={(e) => update("activeHoursEnd", e.target.value)} />
                </Field>
              </div>
              <p className="text-xs text-muted mt-4 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                Shift length: {shiftLabel(form.activeHoursStart, form.activeHoursEnd)}
              </p>
            </CardBody>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader
              title="Office location"
              description="Optional. Agents use these to switch to office mode automatically when a person arrives."
            />
            <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Office Wi-Fi SSID" htmlFor="ssid" hint="Exact network name">
                <div className="relative">
                  <Wifi className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-2 pointer-events-none" />
                  <Input id="ssid" className="pl-9" value={form.officeWifiSsid} onChange={(e) => update("officeWifiSsid", e.target.value)} placeholder="Corp-WiFi" />
                </div>
              </Field>
              <Field label="Latitude" htmlFor="lat" error={fieldErrors.officeLatitude}>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-2 pointer-events-none" />
                  <Input id="lat" inputMode="decimal" className="pl-9 tabular" value={form.officeLatitude} onChange={(e) => update("officeLatitude", e.target.value)} placeholder="12.9716" />
                </div>
              </Field>
              <Field label="Longitude" htmlFor="lng" error={fieldErrors.officeLongitude}>
                <Input id="lng" inputMode="decimal" className="tabular" value={form.officeLongitude} onChange={(e) => update("officeLongitude", e.target.value)} placeholder="77.5946" />
              </Field>
              <Field label="Geofence radius" htmlFor="radius" error={fieldErrors.officeGeofenceRadius}>
                <div className="relative">
                  <Input id="radius" inputMode="numeric" className="pr-8 tabular" value={form.officeGeofenceRadius} onChange={(e) => update("officeGeofenceRadius", e.target.value)} placeholder="200" />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">m</span>
                </div>
              </Field>
            </CardBody>
          </Card>
        </fieldset>
      </form>
    </>
  );
}

function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function shiftLabel(start: string, end: string): string {
  const mins = toMinutes(end) - toMinutes(start);
  if (mins <= 0) return "invalid";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
