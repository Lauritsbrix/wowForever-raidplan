import * as React from "react";
import { AlertTriangle, Inbox } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function ErrorBanner({
  title = "Action could not be completed",
  message,
  className,
}: {
  title?: string;
  message: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-2xl border border-[#ff453a]/30 bg-[#ff453a]/10 px-4 py-3.5 text-sm text-[#ffb4af]",
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ff453a]" />
      <div className="min-w-0">
        <p className="font-semibold text-[#f5f5f7]">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-[#ffb4af]">{message}</p>
      </div>
    </div>
  );
}

export function EmptyStateCard({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-[#a1a1aa]">
          {icon ?? <Inbox className="h-5 w-5" />}
        </div>
        <h3 className="mt-4 text-base font-semibold text-[#f5f5f7]">{title}</h3>
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[#a1a1aa]">
          {description}
        </p>
        {action ? <div className="mt-5">{action}</div> : null}
      </CardContent>
    </Card>
  );
}

export function LoadingCardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Card className="animate-pulse">
      <CardContent className="space-y-3 p-5">
        <div className="h-4 w-1/3 rounded-lg bg-white/10" />
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-10 w-full rounded-xl bg-white/[0.05]" />
        ))}
      </CardContent>
    </Card>
  );
}
