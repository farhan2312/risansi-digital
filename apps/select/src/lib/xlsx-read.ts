/**
 * Minimal .xlsx reader (browser only, no dependency) — the first worksheet as
 * rows of cell text. Enough for uploading a sheet this app downloaded (e.g. the
 * Motor Master price update) after it was filled in and saved by Excel.
 *
 * An .xlsx is a ZIP of XML parts: the ZIP is walked through its central
 * directory, entries are inflated with the browser's own DecompressionStream
 * ("deflate-raw"; STORED entries are used as they are), and the XML is read
 * with DOMParser. Shared strings, inline strings, numbers and booleans are
 * read; formulas give their last calculated value (what Excel saved).
 */

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function readEntries(buf: ArrayBuffer): ZipEntry[] {
  const v = new DataView(buf);
  // End of central directory: the last 0x06054b50 within the trailing 64 KB.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not an Excel (.xlsx) file.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("The Excel file looks damaged.");
    const method = v.getUint16(p + 10, true);
    const compressedSize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localOffset = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    out.push({ name, method, compressedSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function entryText(buf: ArrayBuffer, e: ZipEntry): Promise<string> {
  const v = new DataView(buf);
  const start = e.localOffset + 30 + v.getUint16(e.localOffset + 26, true) + v.getUint16(e.localOffset + 28, true);
  const raw = new Uint8Array(buf, start, e.compressedSize);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method !== 8) throw new Error("This Excel file uses an unsupported compression.");
  const stream = new Blob([raw as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const xml = (text: string) => new DOMParser().parseFromString(text, "application/xml");
const all = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagNameNS("*", tag));
const textOf = (el: Element) => all(el, "t").map((t) => t.textContent ?? "").join("");

/** "C12" → 2 (0-based column). */
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref.toUpperCase())?.[0] ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** The first worksheet of an .xlsx file, as rows of cell text ("" for empty cells). */
export async function readXlsxRows(file: Blob): Promise<string[][]> {
  const buf = await file.arrayBuffer();
  const entries = readEntries(buf);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\/+/, ""), e]));
  const read = async (name: string) => {
    const e = byName.get(name);
    return e ? entryText(buf, e) : null;
  };

  // The first sheet in workbook order → its part, via the workbook's relationships.
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = await read("xl/workbook.xml");
  const rels = await read("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const first = all(xml(wb), "sheet")[0];
    const rid = first?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? first?.getAttribute("r:id");
    const rel = all(xml(rels), "Relationship").find((r) => r.getAttribute("Id") === rid);
    const target = rel?.getAttribute("Target");
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }
  const sheet = await read(sheetPath);
  if (!sheet) throw new Error("No worksheet found in the Excel file.");

  const sstText = await read("xl/sharedStrings.xml");
  const shared = sstText ? all(xml(sstText), "si").map(textOf) : [];

  const rows: string[][] = [];
  for (const row of all(xml(sheet), "row")) {
    const r = Number(row.getAttribute("r")) - 1;
    const cells: string[] = [];
    let next = 0;
    for (const c of all(row, "c")) {
      const ref = c.getAttribute("r");
      const col = ref ? colIndex(ref) : next;
      next = col + 1;
      const type = c.getAttribute("t");
      const vEl = all(c, "v")[0];
      const v = vEl?.textContent ?? "";
      let value: string;
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = all(c, "is")[0] ? textOf(all(c, "is")[0]) : "";
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else value = v;
      while (cells.length < col) cells.push("");
      cells[col] = value.trim();
    }
    rows[Number.isFinite(r) && r >= 0 ? r : rows.length] = cells;
  }
  return Array.from(rows, (r) => r ?? []);
}
