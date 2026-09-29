"use client";

import React, { createContext, useContext } from "react";
import type { SessionUser } from "./api";
import type { Metrics } from "./types";
import { isAdminRole } from "./api";
import { useApi, type ApiState } from "./use-api";

interface SessionContextValue {
  user: SessionUser;
  /** Company-wide metrics; only fetched for admins/managers, shared by every page. */
  metrics: ApiState<Metrics>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const metrics = useApi<Metrics>(isAdminRole(user.role) ? `/api/admin/metrics?tz=${tz}` : null, { refreshMs: 60000 });
  return <SessionContext.Provider value={{ user, metrics }}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
