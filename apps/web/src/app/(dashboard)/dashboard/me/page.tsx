"use client";

import React from "react";
import { CalendarDays, Clock, Coffee, Laptop, Sunrise, Timer } from "lucide-react";
import { useApi, useNow } from "@/lib/use-api";
import { useSession } from "@/lib/session-context";
import type { MeMetrics } from "@/lib/types";
import { formatAgo, formatDate, formatDuration, formatHours, formatTime, titleCase } from "@/lib/format";
import { Badge, Card, CardBody, CardHeader, StatusBadge } from "@/components/ui/primitives";
import { CardSkeleton, EmptyState, ErrorState, PageHeader, StatSkeletonGrid } from "@/components/ui/states";
import { StatCard } from "@/components/ui/stat-card";
import { DayTimeline, ProgressRing, RankedBars, TrendBarChart } from "@/components/ui/charts";

export default function MyActivityPage() {
  const { user } = useSession();
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const { data, error, status, loading, refresh } = useApi<MeMetrics>(`/api/me/metrics?tz=${tz}`, { refreshMs: 60000 });
  const now = useNow();

  if (loading && !data) {
    return (
      <>
        <PageHeader title="My activity" description="Loading your day…" />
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
        <PageHeader title="My activity" />
        <ErrorState message={error} status={status} onRetry={refresh} />
      </>
    );
  }
  if (!data) return null;

  const policy = data.company?.policy ?? null;
  const goalSeconds = policy ? shiftSeconds(policy.activeHoursStart, policy.activeHoursEnd) : null;
  const todayPct = goalSeconds ? Math.min(100, Math.round((data.today.totalSeconds / goalSeconds) * 100)) : null;
  const weekTotalHours = data.week.trend.reduce((s, d) => s + d.hours, 0);
  const activeDays = data.week.trend.filter((d) => d.hours > 0).length;
  const hasAnything = data.week.totalSeconds > 0 || data.recentSessions.length > 0;

  return (
    <>
      <PageHeader
        title={`Hi ${user.name.split(" ")[0]}`}
        description={new Date().toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" })}
        actions={<StatusBadge status={data.user.status} />}
      />

      {!hasAnything && (
        <div className="mb-4">
          <Card>
            <CardBody className="pt-5">
              <EmptyState
                icon={Laptop}
                title="Nothing synced yet"
                description="Sign in to the Oozee desktop app with this account. Your sessions, breaks and app usage will show up here about a minute after they're recorded."
              />
            </CardBody>
          </Card>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-4">
        <StatCard
          icon={Clock}
          label="Today"
          value={formatDuration(data.today.totalSeconds, { compact: true })}
          hint={
            goalSeconds
              ? `${todayPct}% of a ${formatDuration(goalSeconds, { compact: true })} shift`
              : `${formatDuration(data.today.manualSeconds)} manual`
          }
        />
        <StatCard
          icon={CalendarDays}
          label="This week"
          value={formatHours(parseFloat(weekTotalHours.toFixed(1)))}
          hint={activeDays ? `${activeDays} active day${activeDays > 1 ? "s" : ""} · ${formatHours(parseFloat((weekTotalHours / activeDays).toFixed(1)))} avg` : "No activity yet"}
        />
        <StatCard
          icon={Coffee}
          label="Breaks today"
          value={data.today.breakCount}
          hint={policy ? `Reminder every ${policy.breakIntervalMinutes} min` : "No policy set"}
          tone="warning"
        />
        <StatCard
          icon={Sunrise}
          label="First activity"
          value={formatTime(data.today.firstActivity)}
          hint={data.today.lastActivity ? `Last seen ${formatAgo(data.user.lastSeen, now)}` : "No activity today"}
          tone="neutral"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3 mb-4">
        <Card className="lg:col-span-2">
          <CardHeader title="Hours per day" description="Last 7 days" />
          <CardBody>
            {weekTotalHours === 0 ? (
              <EmptyState compact title="No sessions this week" />
            ) : (
              <TrendBarChart data={data.week.trend} goalHours={goalSeconds ? goalSeconds / 3600 : null} height={200} />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Today's progress" description={policy ? `Shift ${policy.activeHoursStart} – ${policy.activeHoursEnd}` : undefined} />
          <CardBody className="flex items-center gap-5">
            <ProgressRing
              value={data.today.totalSeconds}
              max={goalSeconds || Math.max(1, data.today.totalSeconds)}
              size={124}
              tone={todayPct !== null && todayPct >= 100 ? "success" : "brand"}
            >
              <span className="text-xl font-semibold tabular leading-none">{todayPct !== null ? `${todayPct}%` : "—"}</span>
              <span className="text-[11px] text-muted mt-1">of shift</span>
            </ProgressRing>
            <dl className="text-sm space-y-2.5 flex-1">
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Tracked</dt>
                <dd className="tabular font-medium">{formatDuration(data.today.totalSeconds)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Automatic</dt>
                <dd className="tabular">{formatDuration(data.today.automaticSeconds)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Manual</dt>
                <dd className="tabular">{formatDuration(data.today.manualSeconds)}</dd>
              </div>
              {goalSeconds && (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Remaining</dt>
                  <dd className="tabular">{formatDuration(Math.max(0, goalSeconds - data.today.totalSeconds))}</dd>
                </div>
              )}
            </dl>
          </CardBody>
        </Card>
      </div>

      {data.timeline.length > 0 && policy && (
        <Card className="mb-4">
          <CardHeader title="Today's timeline" description="Built from lock and unlock events reported by your agent" />
          <CardBody>
            <DayTimeline events={data.timeline} dayStart={policy.activeHoursStart} dayEnd={policy.activeHoursEnd} now={now} />
          </CardBody>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Top apps today" description="Foreground time" />
          <CardBody>
            {data.topApps.length === 0 ? (
              <EmptyState compact title="No app usage yet" />
            ) : (
              <RankedBars
                items={data.topApps.slice(0, 6).map((a) => ({ label: a.name, value: a.durationMinutes }))}
                formatValue={(m) => formatDuration(m * 60)}
              />
            )}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Recent sessions" description="Most recent first" />
          <CardBody className="pt-0 px-0 pb-0">
            {data.recentSessions.length === 0 ? (
              <div className="px-5 pb-5">
                <EmptyState compact title="No sessions yet" />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted text-left">
                    <tr className="border-y border-border bg-surface-2/60">
                      <th className="px-5 py-2.5 font-medium">Date</th>
                      <th className="px-5 py-2.5 font-medium">Start</th>
                      <th className="px-5 py-2.5 font-medium">End</th>
                      <th className="px-5 py-2.5 font-medium">Type</th>
                      <th className="px-5 py-2.5 font-medium">Status</th>
                      <th className="px-5 py-2.5 font-medium text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.recentSessions.map((s) => (
                      <tr key={s.id} className="hover:bg-surface-2/60">
                        <td className="px-5 py-2.5 whitespace-nowrap">{s.date ? formatDate(`${s.date}T00:00:00Z`) : "—"}</td>
                        <td className="px-5 py-2.5 tabular text-fg-2">{formatTime(s.startTime)}</td>
                        <td className="px-5 py-2.5 tabular text-fg-2">{s.endTime ? formatTime(s.endTime) : "—"}</td>
                        <td className="px-5 py-2.5">
                          <Badge tone={s.type === "automatic" ? "brand" : "neutral"}>
                            <Timer className="w-3 h-3" /> {titleCase(s.type) || "Manual"}
                          </Badge>
                        </td>
                        <td className="px-5 py-2.5">
                          <Badge tone={s.status === "completed" ? "success" : s.status === "active" ? "brand" : "warning"} dot>
                            {titleCase(s.status) || "Unknown"}
                          </Badge>
                        </td>
                        <td className="px-5 py-2.5 text-right tabular font-medium">{formatDuration(s.totalSeconds, { compact: true })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function shiftSeconds(start: string, end: string): number | null {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return null;
  const mins = eh * 60 + em - (sh * 60 + sm);
  return mins > 0 ? mins * 60 : null;
}
