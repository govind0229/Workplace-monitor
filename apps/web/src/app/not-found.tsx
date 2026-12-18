import Link from "next/link";
import { Compass } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-dvh flex items-center justify-center p-6 bg-bg text-fg">
      <div className="max-w-md w-full text-center">
        <div className="mx-auto w-11 h-11 rounded-xl bg-surface-2 border border-border text-muted flex items-center justify-center mb-4">
          <Compass className="w-5 h-5" />
        </div>
        <h1 className="text-lg font-semibold">Page not found</h1>
        <p className="text-sm text-muted mt-2">The page you&apos;re looking for doesn&apos;t exist or has moved.</p>
        <Link href="/dashboard" className="inline-flex mt-6 h-10 px-4 items-center rounded-xl bg-brand text-brand-fg text-sm font-medium">
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
