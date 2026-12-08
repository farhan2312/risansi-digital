import "server-only";
// The ERP API's keys (Admin → ERP API). A key is shown once, when made; only
// its SHA-256 and its first characters are kept. A revoked key opens nothing.

import { createHash, randomBytes } from "node:crypto";
import { query } from "@/lib/db";

export type ApiKeyRow = {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  created_by_name: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_by_name: string | null;
};

const PREFIX = "rsk_";
const hashOf = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

/** Every key, newest first. */
export async function listApiKeys(): Promise<ApiKeyRow[]> {
  const r = await query<ApiKeyRow>(
    `SELECT k.id, k.name, k.key_prefix,
            to_char(k.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            cu.full_name AS created_by_name,
            to_char(k.last_used_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_used_at,
            to_char(k.revoked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS revoked_at,
            ru.full_name AS revoked_by_name
       FROM api_keys k
       LEFT JOIN users cu ON cu.id = k.created_by
       LEFT JOIN users ru ON ru.id = k.revoked_by
      ORDER BY k.created_at DESC`
  );
  return r.rows;
}

/** A new key for `name`: the key itself, to show once. */
export async function createApiKey(name: string, userId: string): Promise<{ id: string; key: string }> {
  const key = PREFIX + randomBytes(24).toString("base64url");
  const r = await query<{ id: string }>(
    `INSERT INTO api_keys (name, key_prefix, key_hash, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [name, key.slice(0, PREFIX.length + 6), hashOf(key), userId]
  );
  return { id: r.rows[0].id, key };
}

/** Revoke a key: it stops working at once. False when it was already revoked or is not there. */
export async function revokeApiKey(id: string, userId: string): Promise<{ name: string } | null> {
  const r = await query<{ name: string }>(
    `UPDATE api_keys SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING name`,
    [id, userId]
  );
  return r.rows[0] ?? null;
}

/**
 * The key a request carries (Authorization: Bearer <key>, or X-API-Key), if
 * it is a live one; its last use is noted. Null otherwise.
 */
export async function verifyApiKey(headers: Headers): Promise<{ id: string; name: string } | null> {
  const auth = headers.get("authorization") ?? "";
  const key = (/^Bearer\s+(.+)$/i.exec(auth)?.[1] ?? headers.get("x-api-key") ?? "").trim();
  if (!key.startsWith(PREFIX) || key.length > 200) return null;
  const r = await query<{ id: string; name: string }>(
    `UPDATE api_keys SET last_used_at = now() WHERE key_hash = $1 AND revoked_at IS NULL RETURNING id, name`,
    [hashOf(key)]
  );
  return r.rows[0] ?? null;
}
