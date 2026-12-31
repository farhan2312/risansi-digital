import "server-only";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import type { Cell, SheetRows } from "@/lib/shortage/engine";

// Shortage planning (temporary module): an ERP Excel file as plain rows, a
// sheet at a time, read as a stream (the BOM master is ~85,000 rows) so it
// stays light on memory. Row i is the sheet's row i + 1, cell j its column j + 1.

function plain(v: unknown): Cell {
  if (v == null) return null;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((t) => t.text ?? "").join("");
    if ("result" in o) return plain(o.result);
    if ("text" in o) return plain(o.text);
    if ("error" in o) return null;
  }
  return String(v);
}

/**
 * Calls `take` with each sheet's rows until it returns something, and returns
 * that (null when no sheet does). Throws when the bytes are not an Excel file.
 */
export async function readSheets<T>(bytes: Buffer, take: (rows: SheetRows) => T | null): Promise<T | null> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(bytes), {
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "cache",
    worksheets: "emit",
    entries: "emit",
  });
  for await (const sheet of reader) {
    const rows: SheetRows = [];
    for await (const row of sheet as AsyncIterable<ExcelJS.Row>) {
      const values = row.values as unknown[];
      const out: Cell[] = [];
      for (let c = 1; c < values.length; c++) out.push(plain(values[c]));
      rows[row.number - 1] = out;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    const got = take(rows);
    if (got) return got;
  }
  return null;
}
