"use client";

// An Excel export shown first, then downloaded (user, 2026-12-22): the sheet as a table, with
// its merged cells, fills, bold and alignment as the workbook has them.
import { Download, FileSpreadsheet } from "lucide-react";

import { Button } from "@/components/shadcn/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";
import { downloadXlsx, type XlsxSheet } from "../../lib/xlsx";

/** Excel column widths (characters) as pixels, roughly as Excel draws them. */
const px = (chars: number) => Math.round(chars * 7 + 10);

export default function XlsxPreviewModal({ sheet, fileName, onClose }: { sheet: XlsxSheet; fileName: string; onClose: () => void }) {
  // A cell merged down covers the cells below it: those rows still hold an empty cell there.
  const covered = new Set<string>();
  sheet.rows.forEach((row, r) => {
    let col = 0;
    for (const cell of row) {
      const span = cell.colSpan ?? 1;
      for (let dr = 1; dr < (cell.rowSpan ?? 1); dr++) for (let dc = 0; dc < span; dc++) covered.add(`${r + dr}:${col + dc}`);
      col += span;
    }
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="full" className="max-w-[min(1400px,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-4 text-success" /> Preview
          </DialogTitle>
          <DialogDescription className="truncate">{fileName}</DialogDescription>
        </DialogHeader>
        <DialogBody className="p-0">
          <div className="overflow-auto">
            <table className="border-collapse text-[11.5px] text-foreground" style={{ tableLayout: "fixed" }}>
              {sheet.columnWidths && (
                <colgroup>
                  {sheet.columnWidths.map((w, i) => (
                    <col key={i} style={{ width: px(w), minWidth: px(w) }} />
                  ))}
                </colgroup>
              )}
              <tbody>
                {sheet.rows.map((row, r) => {
                  let col = 0;
                  return (
                    <tr key={r}>
                      {row.map((cell, i) => {
                        const at = col;
                        col += cell.colSpan ?? 1;
                        if (covered.has(`${r}:${at}`)) return null;
                        return (
                          <td
                            key={i}
                            colSpan={cell.colSpan}
                            rowSpan={cell.rowSpan}
                            className="border border-[#9aa4ae] px-1.5 py-1 align-middle"
                            style={{
                              background: cell.fill ? `#${cell.fill}` : undefined,
                              color: cell.color ? `#${cell.color}` : cell.fill ? "#0f172a" : undefined,
                              fontWeight: cell.bold ? 600 : undefined,
                              textAlign: cell.align,
                              whiteSpace: cell.wrap ? "normal" : "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              height: cell.rowHeight ? Math.round(cell.rowHeight * 1.33) : undefined,
                            }}
                            title={cell.value === null || cell.value === "" ? undefined : String(cell.value)}
                          >
                            {cell.value}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => downloadXlsx(fileName, [sheet])}>
            <Download /> Download Excel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
