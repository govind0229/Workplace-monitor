"use client";

import React, { useMemo, useState } from "react";
import { ArrowDownUp, Search, Users, X } from "lucide-react";
import { useSession } from "@/lib/session-context";
import { formatAgo, formatDuration, titleCase } from "@/lib/format";
import { useNow } from "@/lib/use-api";
import type { Employee } from "@/lib/types";
import { Avatar, Badge, Button, Card, Input, ProgressBar, SegmentedControl, StatusBadge } from "@/components/ui/primitives";
import { CardSkeleton, EmptyState, ErrorState, PageHeader } from "@/components/ui/states";
import { cn } from "@/lib/cn";

type Filter = "all" | "active" | "away" | "offline";
type SortKey = "name" | "today" | "lastSeen";

function matches(status: string, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "away") return status === "away" || status === "break";
  return status === filter;
}

export default function PeoplePage() {
  const { metrics } = useSession();
  const { data, error, status, loading, refresh } = metrics;
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("today");
  const [selected, setSelected] = useState<Employee | null>(null);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.employees.filter(
      (e) => matches(e.status, filter) && (!q || e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q))
    );
    return list.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "today") return (b.todaySeconds || 0) - (a.todaySeconds || 0);
      return (b.lastSeen ? +new Date(b.lastSeen) : 0) - (a.lastSeen ? +new Date(a.lastSeen) : 0);
    });
  }, [data, filter, query, sort]);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="People" />
        <CardSkeleton lines={8} />
      </>
    );
  }
  if (error && !data) {
    return (
      <>
        <PageHeader title="People" />
        <ErrorState message={error} status={status} onRetry={refresh} />
      </>
    );
  }
  if (!data) return null;

  const maxToday = Math.max(1, ...data.employees.map((e) => e.todaySeconds || 0));
  const counts = {
    all: data.employees.length,
    active: data.summary.activeNow,
    away: data.summary.awayNow,
    offline: data.summary.offlineNow,
  };

  return (
    <>
      <PageHeader
        title="People"
        description={`${data.employees.length} people in ${data.company.name}`}
      />

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <SegmentedControl<Filter>
          value={filter}
          onChange={setFilter}
          size="sm"
          options={[
            { value: "all", label: `All · ${counts.all}` },
            { value: "active", label: `Active · ${counts.active}` },
            { value: "away", label: `Away · ${counts.away}` },
            { value: "offline", label: `Offline · ${counts.offline}` },
          ]}
        />
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-2 pointer-events-none" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            className="pl-9 pr-8 h-9"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-fg p-0.5 rounded"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <SortButton sort={sort} onChange={setSort} />
      </div>

      <div className={cn("grid gap-4", selected && "xl:grid-cols-[1fr_360px]")}>
        <Card>
          {rows.length === 0 ? (
            <EmptyState icon={Users} title="No one matches" description="Try a different filter or search term." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted text-left">
                  <tr className="border-b border-border bg-surface-2/60">
                    <th className="px-5 py-3 font-medium">Person</th>
                    <th className="px-5 py-3 font-medium">Role</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium w-56">Today</th>
                    <th className="px-5 py-3 font-medium">Last seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((e) => (
                    <tr
                      key={e.id}
                      onClick={() => setSelected(e)}
                      className={cn(
                        "cursor-pointer transition-colors hover:bg-surface-2/60",
                        selected?.id === e.id && "bg-brand-soft/60 hover:bg-brand-soft/60"
                      )}
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={e.name} src={e.avatarUrl} size={34} status={e.isStale ? "offline" : e.status} />
                          <div className="min-w-0">
                            <div className="font-medium truncate">{e.name}</div>
                            <div className="text-xs text-muted truncate">{e.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <Badge tone={e.role === "ADMIN" ? "brand" : e.role === "MANAGER" ? "warning" : "neutral"}>
                          {titleCase(e.role)}
                        </Badge>
                      </td>
                      <td className="px-5 py-3">
                        <StatusBadge status={e.isStale ? "offline" : e.status} />
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <ProgressBar value={e.todaySeconds || 0} max={maxToday} className="flex-1" />
                          <span className="tabular text-fg-2 w-14 text-right">{formatDuration(e.todaySeconds || 0, { compact: true })}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-fg-2 whitespace-nowrap">
                        {formatAgo(e.lastSeen, now)}
                        {e.isStale && <span className="text-warning text-xs ml-2">stale</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {selected && (
          <PersonPanel person={selected} now={now} onClose={() => setSelected(null)} policyMinutes={data.company.policy?.breakIntervalMinutes} />
        )}
      </div>
    </>
  );
}

function SortButton({ sort, onChange }: { sort: SortKey; onChange: (s: SortKey) => void }) {
  const next: Record<SortKey, SortKey> = { today: "lastSeen", lastSeen: "name", name: "today" };
  const label: Record<SortKey, string> = { today: "Most time today", lastSeen: "Recently seen", name: "Name" };
  return (
    <Button variant="secondary" size="sm" onClick={() => onChange(next[sort])} title="Change sort">
      <ArrowDownUp className="w-3.5 h-3.5" /> {label[sort]}
    </Button>
  );
}

function PersonPanel({
  person,
  now,
  onClose,
  policyMinutes,
}: {
  person: Employee;
  now: number;
  onClose: () => void;
  policyMinutes?: number;
}) {
  return (
    <Card className="self-start animate-fade-up xl:sticky xl:top-24">
      <div className="p-5 border-b border-border flex items-start gap-3">
        <Avatar name={person.name} src={person.avatarUrl} size={48} status={person.isStale ? "offline" : person.status} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold truncate">{person.name}</div>
          <div className="text-xs text-muted truncate">{person.email}</div>
          <div className="mt-2 flex items-center gap-2">
            <StatusBadge status={person.isStale ? "offline" : person.status} />
            <Badge tone={person.role === "ADMIN" ? "brand" : person.role === "MANAGER" ? "warning" : "neutral"}>
              {titleCase(person.role)}
            </Badge>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 -mr-1.5 -mt-1.5 rounded-lg text-muted hover:text-fg hover:bg-surface-2"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <dl className="p-5 text-sm space-y-3">
        <Item label="Tracked today" value={formatDuration(person.todaySeconds || 0)} />
        <Item label="Last heartbeat" value={formatAgo(person.lastSeen, now)} />
        <Item label="Agent" value={person.isStale ? "Silent for 15m+" : "Reporting"} tone={person.isStale ? "warning" : "success"} />
        <Item label="Clock in" value={person.clockInTime || "—"} />
        <Item label="Clock out" value={person.clockOutTime || "—"} />
        {policyMinutes && <Item label="Break reminder" value={`Every ${policyMinutes} min`} />}
      </dl>
      <div className="px-5 pb-5 text-[11px] text-muted">
        Per-person history and overrides are not available in the API yet; this panel shows what the agent last reported.
      </div>
    </Card>
  );
}

function Item({ label, value, tone }: { label: string; value: string; tone?: "success" | "warning" }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={cn("font-medium tabular text-right", tone === "success" && "text-success", tone === "warning" && "text-warning")}>
        {value}
      </dd>
    </div>
  );
}
