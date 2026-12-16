import { LoadingCardSkeleton } from "@/components/ui/states";

export default function GuildWorkspaceLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading guild view">
      <div className="space-y-2">
        <div className="h-3 w-28 animate-pulse rounded-full bg-white/10" />
        <div className="h-7 w-56 animate-pulse rounded-full bg-white/10" />
        <div className="h-4 w-40 animate-pulse rounded-full bg-white/[0.06]" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <LoadingCardSkeleton rows={3} />
        </div>
        <LoadingCardSkeleton rows={2} />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <LoadingCardSkeleton rows={3} />
        <LoadingCardSkeleton rows={3} />
      </div>
    </div>
  );
}
