"use client";

import React from "react";
import { cn } from "@/lib/cn";
import type { Tone } from "./primitives";

const iconTones: Record<Tone, string> = {
  brand: "bg-brand-soft text-brand-soft-fg",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  neutral: "bg-neutral-soft text-neutral",
};

export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone = "brand",
  trend,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: Tone;
  trend?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("bg-surface border border-border rounded-2xl p-5 shadow-card animate-fade-up", className)}>
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium text-muted uppercase tracking-wide">{label}</span>
        <span className={cn("w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0", iconTones[tone])}>
          <Icon className="w-4 h-4" />
        </span>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl sm:text-[28px] font-semibold tracking-tight tabular text-fg leading-none">{value}</span>
        {trend}
      </div>
      {hint && <p className="text-xs text-muted mt-2 truncate">{hint}</p>}
    </div>
  );
}
