import { Suspense } from "react";
import { ChartWorkspace } from "@/components/chart/ChartWorkspace";

export default function Home() {
  return (
    <Suspense>
      <ChartWorkspace />
    </Suspense>
  );
}
