/**
 * Right-align the numeric columns of the agent's tables.
 *
 * GFM lets a table say its own alignment (`---:` in the delimiter row) and
 * when the agent writes that, remark-gfm carries it through to `align="right"`
 * on the cells and the stylesheet honours it. The agent often does not bother,
 * and a stage-by-stage breakdown with its counts and crores ragged down the
 * left edge is hard to read down a column.
 *
 * So: before rendering, read each column and right-align the ones that are
 * entirely numeric. Whole columns only. Half a column aligned one way and half
 * the other is worse than leaving it alone, and a right-aligned column of
 * client names is worse still, so anything that is not plainly a number
 * leaves its column where it was.
 *
 * This runs on the mdast tree rather than in a `components` override because
 * the decision belongs to the column, and a `td` has no way to ask what the
 * rest of its column looks like.
 */

/** The little of mdast this needs. Narrowed at runtime, so no node types. */
interface MdNode {
  type: string;
  value?: unknown;
  children?: unknown;
  align?: unknown;
}

type Align = 'left' | 'right' | 'center' | null;

/**
 * A number as the agent writes one: 2,022 · 45.2 · Rs 45.2 Cr · ₹1,23,456
 * · -3 · 18% · 4.5 L. A currency prefix, Indian or Western digit grouping, a
 * decimal tail, a leading minus, and the scale suffixes it uses for rupees.
 */
const NUMERIC = /^(?:rs\.?|inr|₹|\$)?\s*[-−]?\s*\d+(?:,\d+)*(?:\.\d+)?\s*(?:%|k|m|bn|l|lac|lacs|lakh|lakhs|cr|cr\.|crore|crores)?$/i;

/** Blanks and dashes. They say nothing about the column either way. */
const BLANK = /^(?:[-–—]|n\/?a|nil|none|null)?$/i;

export function remarkNumericAlign() {
  // `unknown` keeps this assignable as a unified transformer without pulling
  // in mdast's types, which are only here as somebody else's dependency.
  return (tree: unknown): void => { walk(tree); };
}

function walk(node: unknown): void {
  if (!isNode(node)) return;
  if (node.type === 'table') alignTable(node);
  const kids = node.children;
  if (Array.isArray(kids)) for (const kid of kids) walk(kid);
}

function alignTable(table: MdNode): void {
  const rows = (Array.isArray(table.children) ? table.children : []).filter(isNode)
    .filter(r => r.type === 'tableRow');
  if (rows.length < 2) return;          // a header alone says nothing

  const header = cellsOf(rows[0]);
  const align: Align[] = Array.isArray(table.align)
    ? (table.align as Align[]).slice()
    : header.map(() => null);
  if (align.length === 0) return;

  for (let col = 0; col < align.length; col++) {
    if (align[col]) continue;           // the agent said so; leave it

    let numbers = 0;
    let ok = true;
    for (let r = 1; r < rows.length && ok; r++) {
      const text = textOf(cellsOf(rows[r])[col]);
      if (BLANK.test(text)) continue;
      if (NUMERIC.test(text)) numbers++;
      else ok = false;
    }
    if (ok && numbers > 0) align[col] = 'right';
  }

  table.align = align;
}

function cellsOf(row: MdNode | undefined): (MdNode | undefined)[] {
  if (!row || !Array.isArray(row.children)) return [];
  return row.children.map(c => (isNode(c) ? c : undefined));
}

/** A cell's plain text, so **bold** numbers count as numbers. */
function textOf(cell: MdNode | undefined): string {
  if (!cell) return '';
  const out: string[] = [];
  collect(cell, out);
  return out.join('').replace(/\s+/g, ' ').trim();
}

function collect(node: unknown, out: string[]): void {
  if (!isNode(node)) return;
  if (typeof node.value === 'string') out.push(node.value);
  if (node.type === 'break') out.push(' ');
  const kids = node.children;
  if (Array.isArray(kids)) for (const kid of kids) collect(kid, out);
}

function isNode(value: unknown): value is MdNode {
  return typeof value === 'object' && value !== null && typeof (value as MdNode).type === 'string';
}
