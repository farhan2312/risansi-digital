import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { canViewDepartment, isCrm, isRep } from "@/lib/roles";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Those who see part drawings: Drawing, Planning, Quality and Assembly, and Central or a viewer over them. */
const PART_DEPTS = ["order_drawing", "order_planning", "order_qc", "order_assembly_dispatch"] as const;

/** What a part drawing file is served as: only the types an upload is checked to be. */
const SERVED = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

/**
 * A part drawing file (PDF or image) Drawing uploaded: opened in the browser,
 * or with ?download=1 saved. A deleted one is gone.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || isRep(user.role) || isCrm(user.role) || !PART_DEPTS.some((t) => canViewDepartment(user.role, t))) {
    return new Response("Forbidden", { status: 403 });
  }
  const { id } = await params;
  if (!UUID_RE.test(id)) return new Response("Not found", { status: 404 });
  const res = await query<{ file_name: string; mime_type: string; file_data: Buffer }>(
    `SELECT file_name, mime_type, file_data FROM order_part_drawing_files WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  const file = res.rows[0];
  if (!file) return new Response("Not found", { status: 404 });
  const download = new URL(req.url).searchParams.get("download") === "1";
  const name = encodeURIComponent(file.file_name);
  return new Response(new Uint8Array(file.file_data), {
    headers: {
      "Content-Type": SERVED.has(file.mime_type) ? file.mime_type : "application/octet-stream",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"; filename*=UTF-8''${name}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
