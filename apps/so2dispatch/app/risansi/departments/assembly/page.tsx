import type { Metadata } from "next";
import { AssemblyPackingPage } from "../assembly-packing-page";

export const metadata: Metadata = {
  title: "Assembly | Risansi",
};

export const dynamic = "force-dynamic";

/** Assembly: the pump SOs Planning has ready, assembled lot by lot, and their base plates. */
export default function AssemblyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <AssemblyPackingPage stage="assembly" searchParams={searchParams} />;
}
