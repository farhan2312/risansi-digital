import { Card } from "@/components/shadcn/card";
import { Skeleton } from "@/components/shadcn/skeleton";

/** The dashboard's shape while the first load is in flight, so nothing jumps when it arrives. */
const DashboardSkeleton = () => (
  <div className="flex w-full flex-col gap-5" aria-hidden="true">
    <div className="flex items-end justify-between gap-4">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="h-7 w-72" />
      </div>
      <Skeleton className="h-9 w-44" />
    </div>
    <Skeleton className="h-[104px] w-full rounded-xl" />
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Card key={i} className="gap-3 p-4">
          <Skeleton className="h-4 w-24" />
          <div className="grid grid-cols-2 gap-4">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        </Card>
      ))}
    </div>
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <Skeleton className="h-80 rounded-xl lg:col-span-2" />
      <Skeleton className="h-80 rounded-xl" />
    </div>
  </div>
);

export default DashboardSkeleton;
