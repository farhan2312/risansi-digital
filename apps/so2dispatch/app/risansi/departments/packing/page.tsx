import type { Metadata } from "next";
import { AssemblyPackingPage } from "../assembly-packing-page";

export const metadata: Metadata = {
  title: "Packing | Risansi",
};

export const dynamic = "force-dynamic";

/** Packing: Spare and Pump, packed lot by lot, wooden boxes and packing slips. */
export default function PackingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <AssemblyPackingPage stage="packing" searchParams={searchParams} />;
}
