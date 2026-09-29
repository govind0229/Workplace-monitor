"use client";

import React, { useId, useState } from "react";
import { cn } from "@/lib/cn";
import { formatHours, weekdayShort } from "@/lib/format";
import type { TrendPoint } from "@/lib/types";

/* ---------- Weekly bar chart (single series, brand hue) ---------- */

export function TrendBarChart({
  data,
  goalHours,
  height = 180,
  className,
}: {
  data: TrendPoint[];
  goalHours?: number | null;
  height?: number;
  className?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = useId();
  const max = Math.max(1, goalHours || 0, ...data.map((d) => d.hours));
  const W = 100;
  const H = 100;
  const padTop = 12;
  const plotH = H - padTop;
  const n = data.length || 1;
  const slot = W / n;
  const barW = Math.min(slot * 0.56, 14);
  const y = (v: number) => padTop + plotH - (v / max) * plotH;
  const todayIdx = data.length - 1;

  return (
    <div className={cn("relative", className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="w-full block"
        style={{ height }}
        role="img"
        aria-label="Hours tracked per day over the last 7 days"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1="0"
            x2={W}
            y1={y(max * f)}
            y2={y(max * f)}
            stroke="var(--border)"
            strokeWidth="0.4"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {goalHours ? (
          <line
            x1="0"
            x2={W}
            y1={y(goalHours)}
            y2={y(goalHours)}
            stroke="var(--muted)"
            strokeWidth="1"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {data.map((d, i) => {
          const cx = slot * i + slot / 2;
          const top = y(d.hours);
          const barH = Math.max(d.hours > 0 ? 1.5 : 0, padTop + plotH - top);
          const isHover = hover === i;
          return (
            <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={slot * i} y={0} width={slot} height={H} fill="transparent" />
              <rect
                x={cx - barW / 2}
                y={padTop + plotH - barH}
                width={barW}
                height={barH}
                rx={1.6}
                fill={i === todayIdx ? "var(--chart-1)" : `url(#${gradientId})`}
                opacity={hover === null || isHover ? 1 : 0.55}
                style={{ transition: "opacity 120ms" }}
              />
              {d.hours === 0 && (
                <rect x={cx - barW / 2} y={padTop + plotH - 0.8} width={barW} height={0.8} rx={0.4} fill="var(--border-strong)" />
              )}
            </g>
          );
        })}
      </svg>

      <div className="mt-2 grid text-[11px] text-muted" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {data.map((d, i) => (
          <span key={d.date} className={cn("text-center tabular", i === todayIdx && "text-fg font-medium")}>
            {i === todayIdx ? "Today" : weekdayShort(d.date)}
          </span>
        ))}
      </div>

      {hover !== null && data[hover] && (
        <div
          className="pointer-events-none absolute -top-1 -translate-x-1/2 -translate-y-full rounded-lg bg-fg text-bg text-xs px-2.5 py-1.5 shadow-pop whitespace-nowrap"
          style={{ left: `${((hover + 0.5) / n) * 100}%` }}
        >
          <span className="font-medium tabular">{formatHours(data[hover].hours)}</span>
          <span className="opacity-70 ml-1.5">
            {new Date(`${data[hover].date}T00:00:00Z`).toLocaleDateString("en", {
              month: "short",
              day: "numeric",
              timeZone: "UTC",
            })}
          </span>
        </div>
      )}
    </div>
  );
}

/* ---------- Horizontal ranked bars (single hue, direct labels) ---------- */

export function RankedBars({
  items,
  formatValue,
  max: maxProp,
  className,
}: {
  items: Array<{ label: string; value: number; hint?: string }>;
  formatValue: (v: number) => string;
  max?: number;
  className?: string;
}) {
  const max = Math.max(1, maxProp ?? 0, ...items.map((i) => i.value));
  return (
    <ul className={cn("space-y-3", className)}>
      {items.map((it, idx) => (
        <li key={`${it.label}-${idx}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm mb-1.5">
            <span className="truncate text-fg-2">
              <span className="text-muted-2 tabular mr-2 text-xs">{String(idx + 1).padStart(2, "0")}</span>
              {it.label}
            </span>
            <span className="tabular text-fg font-medium shrink-0">{formatValue(it.value)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
            <div
              className="h-full rounded-full bg-chart-1 transition-[width] duration-500"
              style={{ width: `${(it.value / max) * 100}%`, opacity: 1 - idx * 0.08 }}
            />
          </div>
          {it.hint && <p className="text-[11px] text-muted mt-1">{it.hint}</p>}
        </li>
      ))}
    </ul>
  );
}

/* ---------- Status donut (status palette, always labeled) ---------- */

export function StatusDonut({
  segments,
  size = 148,
  centerLabel,
  centerValue,
}: {
  segments: Array<{ label: string; value: number; color: string }>;
  size?: number;
  centerLabel?: string;
  centerValue?: React.ReactNode;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  const gap = total > 0 ? 2.5 : 0;
  let offset = 0;

  return (
    <div className="flex items-center gap-6">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="10" />
          {total > 0 &&
            segments.map((s) => {
              const len = (s.value / total) * c;
              const dash = Math.max(0, len - gap);
              const el = (
                <circle
                  key={s.label}
                  cx="50"
                  cy="50"
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="10"
                  strokeLinecap="butt"
                  strokeDasharray={`${dash} ${c - dash}`}
                  strokeDashoffset={-offset}
                  style={{ transition: "stroke-dasharray 400ms" }}
                />
              );
              offset += len;
              return el;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular text-fg leading-none">{centerValue ?? total}</span>
          {centerLabel && <span className="text-[11px] text-muted mt-1">{centerLabel}</span>}
        </div>
      </div>
      <ul className="space-y-2.5 flex-1 min-w-0">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 text-fg-2 min-w-0">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: s.color }} />
              <span className="truncate">{s.label}</span>
            </span>
            <span className="tabular text-fg font-medium">
              {s.value}
              <span className="text-muted text-xs ml-1.5">{total ? Math.round((s.value / total) * 100) : 0}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Progress ring (single hero number) ---------- */

export function ProgressRing({
  value,
  max,
  size = 120,
  stroke = 9,
  children,
  tone = "brand",
}: {
  value: number;
  max: number;
  size?: number;
  stroke?: number;
  children?: React.ReactNode;
  tone?: "brand" | "success" | "warning";
}) {
  const pct = Math.min(1, Math.max(0, value / Math.max(1, max)));
  const r = 50 - stroke / 2;
  const c = 2 * Math.PI * r;
  const color = tone === "success" ? "var(--success)" : tone === "warning" ? "var(--warning)" : "var(--chart-1)";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
          style={{ transition: "stroke-dasharray 600ms ease-out" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

/* ---------- Day timeline strip ---------- */

export function DayTimeline({
  events,
  dayStart,
  dayEnd,
  now,
}: {
  events: Array<{ timestamp: string | null; eventType: string | null; reason: string | null }>;
  dayStart: string;
  dayEnd: string;
  now: number;
}) {
  const valid = events.filter((e) => e.timestamp).map((e) => ({ ...e, t: new Date(e.timestamp as string).getTime() }));
  if (valid.length === 0) return null;
  const [sh, sm] = dayStart.split(":").map(Number);
  const [eh, em] = dayEnd.split(":").map(Number);
  const first = new Date(valid[0].t);
  const base = new Date(first);
  base.setHours(sh, sm, 0, 0);
  const end = new Date(first);
  end.setHours(eh, em, 0, 0);
  const lo = Math.min(base.getTime(), valid[0].t);
  const hi = Math.max(end.getTime(), valid[valid.length - 1].t);
  const span = Math.max(1, hi - lo);

  const spans: Array<{ from: number; to: number; kind: "work" | "break" }> = [];
  for (let i = 0; i < valid.length; i++) {
    const cur = valid[i];
    const next = valid[i + 1];
    const to = next ? next.t : Math.min(hi, now);
    if (to <= cur.t) continue;
    spans.push({ from: cur.t, to, kind: cur.eventType === "lock" ? "break" : "work" });
  }

  return (
    <div>
      <div className="relative h-3 rounded-full bg-surface-3 overflow-hidden">
        {spans.map((s, i) => (
          <div
            key={i}
            className={cn("absolute top-0 h-full", s.kind === "work" ? "bg-chart-1" : "bg-warning/70")}
            style={{
              left: `${((s.from - lo) / span) * 100}%`,
              width: `${Math.max(0.5, ((s.to - s.from) / span) * 100)}%`,
            }}
            title={`${s.kind === "work" ? "Working" : "Away"} · ${new Date(s.from).toLocaleTimeString("en", {
              hour: "numeric",
              minute: "2-digit",
            })} – ${new Date(s.to).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}`}
          />
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-muted mt-1.5 tabular">
        <span>{new Date(lo).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}</span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-sm bg-chart-1" /> Working
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-sm bg-warning/70" /> Away
          </span>
        </span>
        <span>{new Date(hi).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}</span>
      </div>
    </div>
  );
}
