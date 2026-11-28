import { redirect } from "next/navigation";
import { orderEcKind, resolveFocusOrderId } from "@/lib/orders";

export const dynamic = "force-dynamic";

/**
 * The old Assembly & Packing page, now two: Assembly (Pump) and Packing
 * (Spare and Pump). A link here (a notification, a reminder, a bookmark)
 * goes on to the one it means: Pump to Assembly — Packing when it asks for a
 * packing status — and Spare to Packing; with no type, the side its SO is on.
 */
export default async function AssemblyDispatchRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const kind: "spare" | "pump" = params.type
    ? /pump/i.test(params.type) ? "pump" : "spare"
    : (await orderEcKind(await resolveFocusOrderId(params.focus ?? params.thread ?? params.edit))) ?? "spare";
  const stage = kind === "pump" && !params.pkg ? "assembly" : "packing";
  const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
  redirect(`/risansi/departments/${stage}${query ? `?${query}` : ""}`);
}
