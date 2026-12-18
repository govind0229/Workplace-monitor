"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Clock, Coffee, MonitorSmartphone, ShieldCheck, TrendingUp, Users, Wifi } from "lucide-react";
import { isAdminRole } from "@/lib/api";
import { useSession } from "@/lib/session-context";
import { formatAgo, formatDuration, formatHours } from "@/lib/format";
import { useNow } from "@/lib/use-api";
import { Avatar, Badge, Card, CardBody, CardHeader, StatusBadge } from "@/components/ui/primitives";
import { CardSkeleton, EmptyState, ErrorState, PageHeader, StatSkeletonGrid } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { RankedBars, StatusDonut, TrendBarChart } from "@/components/ui/charts";

export default function OverviewPage() {
  const router = useRouter();
  const { user, metrics } = useSession();
  const now = useNow();

  useEffect(() => {
    if (!isAdminRole(user.role)) router.replace("/dashboard/me");
  }, [user.role, router]);

  if (!isAdminRole(user.role)) return null;

  const { data, error, status, loading, refresh } = metrics;

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Overview" description="Loading company activity…" />
        <div className="space-y-4">
          <StatSkeletonGrid />
          <div className="grid gap-4 lg:grid-cols-3">
            <CardSkeleton className="lg:col-span-2" lines={6} />
            <CardSkeleton lines={4} />
          </div>
        </div>
      </>
    );
  }

  if (error && !data) {
    return (
      <>
        <PageHeader title="Overview" />
        <ErrorState message={error} status={status} onRetry={refresh} />
      </>
    );
  }
  if (!data) return null;

  const s = data.summary;
  const policy = data.company.policy;
  const weekTotal = data.weeklyTrend.reduce((sum, d) => sum + d.hours, 0);
  const tracked = data.employees.filter((e) => (e.todaySeconds || 0) > 0);
  const avgSeconds = tracked.length
    ? Math.round(tracked.reduce((sum, e) => sum + (e.todaySeconds || 0), 0) / tracked.length)
    : 0;
  const coverage = s.totalEmployees ? Math.round((s.reportingAgents / s.totalEmployees) * 100) : 0;
  const shiftHours = policy ? shiftLength(policy.activeHoursStart, policy.activeHoursEnd) : null;
  const perPersonGoal = shiftHours ? shiftHours * Math.max(1, s.totalEmployees) : null;

  const leaders = [...data.employees].sort((a, b) => (b.todaySeconds || 0) - (a.todaySeconds || 0)).slice(0, 6);
  const today = new Date().toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });

  return (
    <>
      <PageHeader
        title={`Good ${greeting()}, ${user.name.split(" ")[0]}`}
        description={`${data.company.name} · ${today}`}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-4">
        <StatCard
          icon={Users}
          label="Active now"
          value={s.activeNow}
          hint={`${s.awayNow} away · ${s.offlineNow} offline · ${s.totalEmployees} total`}
          tone="success"
        />
        <StatCard
          icon={Clock}
          label="Hours today"
          value={formatHours(s.totalWorkHoursToday)}
          hint={avgSeconds ? `${formatDuration(avgSeconds)} average per person` : "No sessions synced yet"}
        />
        <StatCard
          icon={TrendingUp}
          label="Last 7 days"
          value={formatHours(parseFloat(weekTotal.toFixed(1)))}
          hint={bestDayHint(data.weeklyTrend)}
        />
        <StatCard
          icon={Wifi}
          label="Agent coverage"
          value={`${coverage}%`}
          hint={s.staleAgents ? `${s.staleAgents} agent${s.staleAgents > 1 ? "s" : ""} silent for 15m+` : "All agents reporting"}
          tone={coverage >= 80 ? "success" : coverage >= 50 ? "warning" : "danger"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3 mb-4">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Hours tracked"
            description="Total across the company, last 7 days (UTC days)"
            action={
              perPersonGoal ? (
                <Badge tone="neutral">Shift capacity {formatHours(perPersonGoal)}/day</Badge>
              ) : null
            }
          />
          <CardBody>
            {weekTotal === 0 ? (
              <EmptyState
                compact
                title="No sessions this week"
                description="Once desktop agents sign in, their sessions appear here within a minute."
              />
            ) : (
              <TrendBarChart data={data.weeklyTrend} goalHours={perPersonGoal} height={200} />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Workforce status" description="Live, from the latest agent heartbeat" />
          <CardBody>
            <StatusDonut
              centerLabel="people"
              segments={[
                { label: "Active", value: s.activeNow, color: "var(--success)" },
                { label: "Away / break", value: s.awayNow, color: "var(--warning)" },
                { label: "Offline", value: s.offlineNow, color: "var(--neutral)" },
              ]}
            />
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader
            title="Top applications"
            description="By time in foreground today"
          />
          <CardBody>
            {data.topApps.length === 0 ? (
              <EmptyState compact title="No app usage yet" />
            ) : (
              <RankedBars
                items={data.topApps.map((a) => ({ label: a.name, value: a.durationMinutes }))}
                formatValue={(m) => formatDuration(m * 60)}
              />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Most time today"
            action={
              <Link href="/dashboard/users" className="text-xs text-brand hover:underline inline-flex items-center gap-0.5">
                All people <ArrowUpRight className="w-3 h-3" />
              </Link>
            }
          />
          <CardBody className="pt-1">
            {leaders.length === 0 ? (
              <EmptyState compact title="No people yet" />
            ) : (
              <ul className="divide-y divide-border">
                {leaders.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-2.5">
                    {/* The stored `status` is never aged out, so a closed laptop
                        still reads "active". Show the dot only for users whose
                        agent is actually reporting (isStale is lastSeen-derived). */}
                    <Avatar name={e.name} src={e.avatarUrl} size={32} status={e.isStale ? "offline" : e.status} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{e.name}</div>
                      <div className="text-[11px] text-muted truncate">
                        {e.todaySeconds ? "active " + formatAgo(e.lastSeen, now) : formatAgo(e.lastSeen, now)}
                      </div>
                    </div>
                    <span className="text-sm tabular font-medium">{formatDuration(e.todaySeconds || 0, { compact: true })}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Policy in effect"
            action={
              <Link href="/dashboard/policies" className="text-xs text-brand hover:underline inline-flex items-center gap-0.5">
                Manage <ArrowUpRight className="w-3 h-3" />
              </Link>
            }
          />
          <CardBody>
            {policy ? (
              <dl className="space-y-3 text-sm">
                <Row icon={Coffee} label="Break reminder" value={`Every ${policy.breakIntervalMinutes} min`} />
                <Row
                  icon={ShieldCheck}
                  label="Screen lock"
                  value={<StatusBadge status={policy.enforceScreenLock === 1 ? "active" : "offline"} />}
                  raw
                />
                <Row icon={Clock} label="Shift hours" value={`${policy.activeHoursStart} – ${policy.activeHoursEnd}`} />
                <Row icon={MonitorSmartphone} label="Breaks logged today" value={String(s.totalBreakCount)} />
              </dl>
            ) : (
              <EmptyState compact title="No policy configured" />
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function Row({
  icon: Icon,
  label,
  value,
  raw,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  raw?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="flex items-center gap-2 text-muted">
        <Icon className="w-4 h-4" />
        {label}
      </dt>
      <dd className={raw ? "" : "font-medium tabular"}>{value}</dd>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

function shiftLength(start: string, end: string): number | null {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return null;
  const mins = eh * 60 + em - (sh * 60 + sm);
  return mins > 0 ? Math.round((mins / 60) * 10) / 10 : null;
}

function bestDayHint(trend: Array<{ date: string; hours: number }>): string {
  const best = trend.reduce((b, d) => (d.hours > b.hours ? d : b), trend[0] || { date: "", hours: 0 });
  if (!best.hours) return "No history yet";
  const day = new Date(`${best.date}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", timeZone: "UTC" });
  return `Best day ${day} · ${formatHours(best.hours)}`;
}
