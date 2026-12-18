"use client";

import React from "react";
import { AlertTriangle, Inbox, RefreshCw, ShieldOff } from "lucide-react";
import { Button, Skeleton } from "./primitives";
import { cn } from "@/lib/cn";

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("mb-6 flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-fg">{title}</h1>
        {description && <p className="text-sm text-muted mt-1">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  compact,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cn("flex flex-col items-center text-center", compact ? "py-6" : "py-12")}>
      <div className="w-10 h-10 rounded-xl bg-surface-2 border border-border flex items-center justify-center mb-3">
        <Icon className="w-5 h-5 text-muted" />
      </div>
      <p className="text-sm font-medium text-fg">{title}</p>
      {description && <p className="text-xs text-muted mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  status,
  onRetry,
  compact,
}: {
  message: string;
  status?: number | null;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const forbidden = status === 403;
  return (
    <div
      className={cn(
        "rounded-2xl border px-5 flex flex-col sm:flex-row sm:items-center gap-4",
        forbidden ? "border-border bg-surface" : "border-danger/30 bg-danger-soft/40",
        compact ? "py-4" : "py-6"
      )}
    >
      <div
        className={cn(
          "w-10 h-10 rounded-xl flex items-center justify-center shrink-0",
          forbidden ? "bg-surface-2 text-muted" : "bg-danger-soft text-danger"
        )}
      >
        {forbidden ? <ShieldOff className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-fg">
          {forbidden ? "You don't have access to this view" : "Something went wrong"}
        </p>
        <p className="text-xs text-muted mt-0.5 break-words">
          {forbidden ? "This page is limited to admins and managers." : message}
        </p>
      </div>
      {onRetry && !forbidden && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </Button>
      )}
    </div>
  );
}

export function StatSkeletonGrid({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-surface border border-border rounded-2xl p-5 space-y-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

export function CardSkeleton({ lines = 5, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn("bg-surface border border-border rounded-2xl p-5 space-y-3", className)}>
      <Skeleton className="h-4 w-40" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className={i % 3 === 2 ? "h-3 w-2/3" : "h-3"} />
      ))}
    </div>
  );
}
