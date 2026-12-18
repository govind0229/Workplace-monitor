"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Activity, AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck, Timer, Wifi, WifiOff } from "lucide-react";
import { API_BASE, apiJson, homeFor, setSession, type SessionUser } from "@/lib/api";
import { Button, Field, Input } from "@/components/ui/primitives";
import { useTheme } from "@/lib/theme";
import { Moon, Sun } from "lucide-react";

interface LoginResponse {
  token: string;
  user: SessionUser;
}

function useApiHealth() {
  const [state, setState] = useState<"checking" | "online" | "offline">("checking");
  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(4000) })
      .then((r) => !cancelled && setState(r.ok ? "online" : "offline"))
      .catch(() => !cancelled && setState("offline"));
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const health = useApiHealth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reason = params.get("reason");
  const next = params.get("next");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setSession(data.token, data.user);
      const target = next && next.startsWith("/dashboard") ? next : homeFor(data.user.role);
      router.replace(target);
    } catch (err) {
      setError((err as Error).message || "Unable to sign in");
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {reason === "expired" && !error && (
        <div className="flex items-start gap-2 text-sm text-warning bg-warning-soft rounded-xl px-3 py-2.5">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Your session expired. Please sign in again.</span>
        </div>
      )}

      <Field label="Work email" htmlFor="email">
        <div className="relative">
          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-2 pointer-events-none" />
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="pl-9"
          />
        </div>
      </Field>

      <Field label="Password" htmlFor="password">
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-2 pointer-events-none" />
          <Input
            id="password"
            type={showPw ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="pl-9 pr-10"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-muted hover:text-fg hover:bg-surface-2"
            aria-label={showPw ? "Hide password" : "Show password"}
          >
            {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </Field>

      {error && (
        <div className="flex items-start gap-2 text-sm text-danger bg-danger-soft rounded-xl px-3 py-2.5" role="alert">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Button type="submit" className="w-full group" loading={loading} disabled={!email || !password}>
        Sign in
        {!loading && <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />}
      </Button>

      <p className="flex items-center justify-center gap-1.5 text-xs text-muted">
        {health === "online" ? (
          <>
            <Wifi className="w-3.5 h-3.5 text-success" /> Connected to {API_BASE.replace(/^https?:\/\//, "")}
          </>
        ) : health === "offline" ? (
          <>
            <WifiOff className="w-3.5 h-3.5 text-danger" /> API unreachable at {API_BASE}
          </>
        ) : (
          <>Checking API…</>
        )}
      </p>
    </form>
  );
}

export default function LoginPage() {
  const { resolved, toggle } = useTheme();
  const year = new Date().getFullYear();

  return (
    <div className="min-h-dvh grid lg:grid-cols-[1.1fr_1fr] bg-bg">
      {/* Brand panel */}
      <aside className="relative hidden lg:flex flex-col justify-between p-12 overflow-hidden bg-[#0f1220] text-white">
        <div
          className="absolute inset-0 opacity-90"
          style={{
            background:
              "radial-gradient(60% 50% at 20% 20%, rgba(99,102,241,.45) 0%, transparent 60%), radial-gradient(50% 50% at 90% 80%, rgba(56,189,248,.28) 0%, transparent 60%), radial-gradient(40% 40% at 60% 40%, rgba(168,85,247,.22) 0%, transparent 60%)",
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.6) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="relative flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 backdrop-blur flex items-center justify-center">
            <Activity className="w-5 h-5" />
          </span>
          <span className="font-semibold tracking-tight text-lg">Oozee</span>
          <span className="text-xs text-white/60 border border-white/15 rounded-full px-2 py-0.5 ml-1">Enterprise</span>
        </div>

        <div className="relative max-w-md">
          <h2 className="text-3xl xl:text-4xl font-semibold tracking-tight leading-tight">
            Know how your team&apos;s day actually went.
          </h2>
          <p className="mt-4 text-white/70 text-sm leading-relaxed">
            Desktop agents sync work sessions, breaks and app usage to one place — so managers see the picture
            and employees keep control of their own time.
          </p>
          <ul className="mt-8 space-y-4 text-sm">
            {[
              [Timer, "Automatic session tracking from screen lock and unlock"],
              [ShieldCheck, "Company-wide break and wellbeing policies, pushed to every agent"],
              [Activity, "Live workforce status and 7-day trends"],
            ].map(([Icon, text], i) => {
              const I = Icon as React.ComponentType<{ className?: string }>;
              return (
                <li key={i} className="flex items-start gap-3">
                  <span className="mt-0.5 w-6 h-6 rounded-md bg-white/10 border border-white/10 flex items-center justify-center shrink-0">
                    <I className="w-3.5 h-3.5" />
                  </span>
                  <span className="text-white/80">{text as string}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <p className="relative text-xs text-white/40">© {year} Oozee. All rights reserved.</p>
      </aside>

      {/* Form panel */}
      <main className="flex flex-col p-6 sm:p-10">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="w-8 h-8 rounded-lg bg-brand text-brand-fg flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </span>
            <span className="font-semibold">Oozee</span>
          </div>
          <button
            type="button"
            onClick={toggle}
            className="p-2 rounded-lg text-muted hover:text-fg hover:bg-surface-2"
            aria-label="Toggle theme"
          >
            {resolved === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-sm animate-fade-up">
            <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
            <p className="text-sm text-muted mt-1 mb-8">Sign in with your company account to continue.</p>
            <Suspense fallback={null}>
              <LoginForm />
            </Suspense>
          </div>
        </div>

        <p className="text-xs text-muted text-center lg:hidden">© {year} Oozee</p>
      </main>
    </div>
  );
}
