"use client";

import React from "react";
import { Activity, Laptop, MonitorSmartphone, Radio, WifiOff } from "lucide-react";
import { useSession } from "@/lib/session-context";
import { formatAgo, formatDuration } from "@/lib/format";
import { useNow } from "@/lib/use-api";
import { API_BASE } from "@/lib/api";
import { Avatar, Badge, Card, CardBody, CardHeader, StatusBadge } from "@/components/ui/primitives";
import { CardSkeleton, EmptyState, ErrorState, PageHeader, StatSkeletonGrid } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { cn } from "@/lib/cn";

export default function AgentsPage() {
  const { metrics } = useSession();
  const { data, error, status, loading, refresh } = metrics;
  const now = useNow(15000);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Agents" />
        <div className="space-y-4">
          <StatSkeletonGrid count={3} />
          <CardSkeleton lines={6} />
        </div>
      </>
    );
  }
  if (error && !data) {
    return (
      <>
        <PageHeader title="Agents" />
        <ErrorState message={error} status={status} onRetry={refresh} />
      </>
    );
  }
  if (!data) return null;

  const s = data.summary;
  const sorted = [...data.employees].sort(
    (a, b) => (b.lastSeen ? +new Date(b.lastSeen) : 0) - (a.lastSeen ? +new Date(a.lastSeen) : 0)
  );
  const never = data.employees.filter((e) => !e.lastSeen).length;
  const coverage = s.totalEmployees ? Math.round((s.reportingAgents / s.totalEmployees) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Agents"
        description="Health of the desktop agents installed on your team's machines"
      />

      <div className="grid gap-4 sm:grid-cols-3 mb-4">
        <StatCard icon={Radio} label="Reporting" value={s.reportingAgents} hint={`${coverage}% of ${s.totalEmployees} enrolled`} tone="success" />
        <StatCard icon={WifiOff} label="Stale" value={s.staleAgents} hint="No heartbeat in the last 15 minutes" tone={s.staleAgents ? "warning" : "neutral"} />
        <StatCard icon={Laptop} label="Never connected" value={never} hint="Accounts that haven't signed in to an agent" tone="neutral" />
      </div>

      <Card>
        <CardHeader
          title="Heartbeats"
          description="Most recent first. Agents push telemetry every minute while signed in."
          action={<Badge tone="neutral">{API_BASE.replace(/^https?:\/\//, "")}</Badge>}
        />
        <CardBody className="px-0 pb-0 pt-1">
          {sorted.length === 0 ? (
            <div className="px-5 pb-5">
              <EmptyState icon={MonitorSmartphone} title="No agents enrolled" description="Employees appear here once they sign in to the desktop app." />
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {sorted.map((e) => {
                const stale = e.isStale ?? (!e.lastSeen || now - +new Date(e.lastSeen) > 15 * 60 * 1000);
                return (
                  <li key={e.id} className="flex items-center gap-4 px-5 py-3">
                    <span
                      className={cn(
                        "relative flex h-2.5 w-2.5 shrink-0",
                        !stale && "after:absolute after:inset-0 after:rounded-full after:bg-success after:animate-ping after:opacity-60"
                      )}
                    >
                      <span className={cn("relative inline-flex h-2.5 w-2.5 rounded-full", stale ? "bg-neutral" : "bg-success")} />
                    </span>
                    <Avatar name={e.name} src={e.avatarUrl} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{e.name}</div>
                      <div className="text-xs text-muted truncate">{e.email}</div>
                    </div>
                    <div className="hidden sm:block text-xs text-muted tabular w-24 text-right">
                      {formatDuration(e.todaySeconds || 0, { compact: true })} today
                    </div>
                    <div className="hidden md:block">
                      <StatusBadge status={e.status} />
                    </div>
                    <Badge tone={stale ? (e.lastSeen ? "warning" : "neutral") : "success"} className="w-28 justify-center">
                      <Activity className="w-3 h-3" />
                      {e.lastSeen ? formatAgo(e.lastSeen, now) : "never"}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>
    </>
  );
}
