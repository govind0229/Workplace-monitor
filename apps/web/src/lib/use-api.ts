"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiJson } from "./api";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  status: number | null;
  loading: boolean;
  refreshing: boolean;
  updatedAt: number | null;
  refresh: () => Promise<void>;
}

interface Result<T> {
  forPath: string | null;
  data: T | null;
  error: string | null;
  status: number | null;
  updatedAt: number | null;
}

/** Fetches a JSON endpoint, refetches on an interval and when the tab regains focus. Pass null to skip. */
export function useApi<T>(path: string | null, opts: { refreshMs?: number } = {}): ApiState<T> {
  const { refreshMs = 0 } = opts;
  const [result, setResult] = useState<Result<T>>({ forPath: null, data: null, error: null, status: null, updatedAt: null });
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);

  const load = useCallback((): Promise<void> => {
    if (!path) return Promise.resolve();
    return apiJson<T>(path)
      .then((data) => {
        if (!alive.current) return;
        setResult({ forPath: path, data, error: null, status: 200, updatedAt: Date.now() });
      })
      .catch((err: ApiError) => {
        if (!alive.current) return;
        setResult((prev) => ({
          forPath: path,
          data: prev.forPath === path ? prev.data : null,
          error: err.message || "Something went wrong",
          status: err.status ?? null,
          updatedAt: prev.forPath === path ? prev.updatedAt : null,
        }));
      })
      .finally(() => {
        if (alive.current) setRefreshing(false);
      });
  }, [path]);

  useEffect(() => {
    alive.current = true;
    if (!path) return;
    load();

    let timer: ReturnType<typeof setInterval> | undefined;
    if (refreshMs > 0) timer = setInterval(load, refreshMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path, refreshMs, load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
  }, [load]);

  const current = result.forPath === path;
  return {
    data: current ? result.data : null,
    error: current ? result.error : null,
    status: current ? result.status : null,
    loading: Boolean(path) && !current,
    refreshing,
    updatedAt: current ? result.updatedAt : null,
    refresh,
  };
}

/** Re-renders on an interval so relative timestamps stay honest without refetching. */
export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
