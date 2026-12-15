import { LoadingCardSkeleton } from "@/components/ui/states";

export default function GlobalLoading() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 px-4 py-10">
      <LoadingCardSkeleton rows={3} />
      <LoadingCardSkeleton rows={2} />
    </div>
  );
}
