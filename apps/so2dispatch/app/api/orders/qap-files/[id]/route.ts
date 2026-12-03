import { getCurrentUser } from "@/lib/session";
import { canSeeQapFiles } from "@/lib/roles";
import { getQapFile } from "@/lib/qap-files";

export const runtime = "nodejs";

/** A QAP SO's file, to download: Central and whoever sees Quality's page. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canSeeQapFiles(user.role)) return new Response("Forbidden", { status: 403 });
  const { id } = await params;
  const file = await getQapFile(id);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.file_data), {
    headers: {
      "Content-Type": file.mime_type || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(file.file_name)}"`,
      "Cache-Control": "no-store",
    },
  });
}
