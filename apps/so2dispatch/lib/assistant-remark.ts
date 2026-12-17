// Two small remark plugins for the AI Assistant's answers (from apps/sales):
//  - remarkDropCodeLabel: drops a bare "SQL used:" line right above a code
//    block (the block itself folds away under "How this was worked out");
//  - remarkNumericAlign: right-aligns a table column that is all numbers.
// Plain module: the browser renders the answers.

type MdNode = { type: string; value?: unknown; children?: unknown; align?: unknown };

const isNode = (v: unknown): v is MdNode => typeof v === "object" && v !== null && typeof (v as MdNode).type === "string";
const kids = (n: MdNode): MdNode[] => (Array.isArray(n.children) ? (n.children as unknown[]).filter(isNode) : []);

function textOf(node: MdNode | undefined): string {
  if (!node) return "";
  if (typeof node.value === "string") return node.value;
  if (node.type === "break") return " ";
  return kids(node).map(textOf).join("");
}

/** "SQL used:", "**Query**", "The SQL I ran:" — and nothing more. */
const LABEL = /^(?:the\s+)?(?:sql|query|sql\s+query|query\s+used)(?:\s+(?:used|run|executed|i\s+ran|that\s+ran))?\s*:?\s*$/i;

export function remarkDropCodeLabel() {
  return (tree: unknown): void => {
    if (!isNode(tree) || !Array.isArray(tree.children)) return;
    const children = tree.children as MdNode[];
    for (let i = children.length - 1; i > 0; i--) {
      const prev = children[i - 1];
      const label = prev?.type === "paragraph" ? textOf(prev).trim() : "";
      if (children[i]?.type === "code" && label.length <= 40 && LABEL.test(label)) children.splice(i - 1, 1);
    }
  };
}

/** 2,022 · 45.2 · ₹1,23,456 · Rs 4.5 L · -3 · 18% */
const NUMERIC = /^(?:rs\.?|inr|₹|\$)?\s*[-−]?\s*\d+(?:,\d+)*(?:\.\d+)?\s*(?:%|k|m|bn|l|lac|lacs|lakh|lakhs|cr|cr\.|crore|crores)?$/i;
const BLANK = /^(?:[-–—]|n\/?a|nil|none|null)?$/i;

type Align = "left" | "right" | "center" | null;

function alignTable(table: MdNode): void {
  const rows = kids(table).filter((r) => r.type === "tableRow");
  if (rows.length < 2) return;
  const align: Align[] = Array.isArray(table.align) ? (table.align as Align[]).slice() : kids(rows[0]).map(() => null);
  for (let col = 0; col < align.length; col++) {
    if (align[col]) continue;
    let numbers = 0;
    let ok = true;
    for (let r = 1; r < rows.length && ok; r++) {
      const text = textOf(kids(rows[r])[col]).replace(/\s+/g, " ").trim();
      if (BLANK.test(text)) continue;
      if (NUMERIC.test(text)) numbers++;
      else ok = false;
    }
    if (ok && numbers > 0) align[col] = "right";
  }
  table.align = align;
}

export function remarkNumericAlign() {
  const walk = (node: unknown): void => {
    if (!isNode(node)) return;
    if (node.type === "table") alignTable(node);
    kids(node).forEach(walk);
  };
  return (tree: unknown): void => walk(tree);
}
