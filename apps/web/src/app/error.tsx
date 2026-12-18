"use client";

import { AlertTriangle } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/primitives";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  return (
    <div className="min-h-dvh flex items-center justify-center p-6 bg-bg text-fg">
      <div className="max-w-md w-full bg-surface border border-border rounded-2xl p-8 text-center shadow-card">
        <div className="mx-auto w-11 h-11 rounded-xl bg-danger-soft text-danger flex items-center justify-center mb-4">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <h1 className="text-lg font-semibold">Something broke</h1>
        <p className="text-sm text-muted mt-2 break-words">{error.message || "An unexpected error occurred."}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button variant="secondary" onClick={() => router.push("/dashboard")}>Go to dashboard</Button>
          <Button onClick={reset}>Try again</Button>
        </div>
      </div>
    </div>
  );
}
