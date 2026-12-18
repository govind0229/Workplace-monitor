import { useSyncExternalStore } from "react";

const TOKEN_KEY = "oz_token";
const USER_KEY = "oz_user";
const SESSION_COOKIE = "oz_session";

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001").replace(/\/+$/, "");

export type Role = "ADMIN" | "MANAGER" | "EMPLOYEE";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  companyId: string;
  companyName?: string;
  avatarUrl?: string | null;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isAdminRole(role?: string | null): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canEditPolicy(role?: string | null): boolean {
  return role === "ADMIN";
}

export function homeFor(role?: string | null): string {
  return isAdminRole(role) ? "/dashboard" : "/dashboard/me";
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init.headers as Record<string, string>) || {}),
  };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return fetch(`${API_BASE}${path}`, { ...init, headers });
}

/** Fetch + parse JSON; throws ApiError. A 401 ends the session and sends the user to login. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(path, init);
  } catch {
    throw new ApiError(0, `Cannot reach the API at ${API_BASE}`);
  }

  if (res.status === 401) {
    clearSession();
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
      window.location.assign(new URL("/login?reason=expired", window.location.origin).toString());
    }
    throw new ApiError(401, "Session expired");
  }

  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok) {
    let msg = `Request failed (HTTP ${res.status})`;
    if (body && typeof body === "object" && "error" in body) {
      msg = String((body as { error: unknown }).error);
    }
    throw new ApiError(res.status, msg);
  }
  return body as T;
}

const sessionListeners = new Set<() => void>();
function emitSession() {
  sessionListeners.forEach((l) => l());
}

export function setSession(token: string, user: SessionUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  document.cookie = `${SESSION_COOKIE}=1; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`;
  emitSession();
}

export function updateStoredUser(patch: Partial<SessionUser>): SessionUser | null {
  const current = getUser();
  if (!current) return null;
  const next = { ...current, ...patch };
  localStorage.setItem(USER_KEY, JSON.stringify(next));
  emitSession();
  return next;
}

/**
 * Stored session as a subscribable store. Returns `undefined` during SSR / before hydration,
 * `null` when signed out, or the user.
 */
export function useStoredUser(): SessionUser | null | undefined {
  return useSyncExternalStore(subscribeSession, getUserSnapshot, () => undefined);
}

let cachedRaw: string | null | undefined;
let cachedUser: SessionUser | null = null;
function getUserSnapshot(): SessionUser | null {
  const raw = getToken() ? localStorage.getItem(USER_KEY) : null;
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedUser = raw ? (JSON.parse(raw) as SessionUser) : null;
    } catch {
      cachedUser = null;
    }
  }
  return cachedUser;
}
function subscribeSession(cb: () => void): () => void {
  sessionListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    sessionListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getUser(): SessionUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  document.cookie = `${SESSION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  emitSession();
}
