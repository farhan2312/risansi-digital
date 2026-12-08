import "server-only";
// The ERP API's answers: JSON, never cached, errors as { error }.

import { verifyApiKey } from "@/lib/api-keys";

export function erpJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function erpError(status: number, error: string): Response {
  return erpJson({ error }, status);
}

/** The request's key, if live; else the 401 to answer with. */
export async function erpAuth(req: Request): Promise<{ ok: true } | { ok: false; response: Response }> {
  const key = await verifyApiKey(req.headers);
  if (!key) {
    return {
      ok: false,
      response: erpError(401, "Missing or invalid API key. Send it as: Authorization: Bearer <key>"),
    };
  }
  return { ok: true };
}
