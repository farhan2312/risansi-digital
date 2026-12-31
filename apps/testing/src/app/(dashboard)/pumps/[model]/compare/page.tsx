import { Suspense } from "react";
import CompareReportsPage from "@/screens/report-compare/CompareReportsPage";

// The screen reads ?old= / ?new= / ?basis= / ?head= (useSearchParams), which Next needs inside Suspense.
export default function Page() {
  return (
    <Suspense>
      <CompareReportsPage />
    </Suspense>
  );
}
