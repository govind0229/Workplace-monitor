import { CardSkeleton, StatSkeletonGrid } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/primitives";

export default function Loading() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-7 w-48" />
      <StatSkeletonGrid />
      <div className="grid gap-4 lg:grid-cols-3">
        <CardSkeleton className="lg:col-span-2" lines={6} />
        <CardSkeleton lines={4} />
      </div>
    </div>
  );
}
