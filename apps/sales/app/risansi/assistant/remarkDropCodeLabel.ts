/**
 * Drop the line that introduces a code block.
 *
 * The agent often writes a bare label above the SQL it ran:
 *
 *     SQL used:
 *     ```sql
 *     SELECT o.stage, ...
 *     ```
 *
 * The block itself is collapsed behind a disclosure in AssistantAnswer, so a
 * label left behind sits above a closed box announcing a thing you cannot see,
 * and announcing it in the one word the reader was not meant to need. It is
 * also the only place the answer says "SQL" out loud, which is why removing it
 * does most of the work here.
 *
 * Deliberately narrow. It removes a paragraph only when the paragraph is
 * nothing but the label - "SQL used:", "Query:", "The SQL I ran:" and the few
 * others below, bold or not - and only when a code block follows it directly.
 * A sentence that merely mentions SQL in passing is prose the agent meant to
 * write, and prose is the reader's. When in doubt this leaves the line alone:
 * a stray label is untidy, a swallowed sentence is a wrong answer.
 */

/** "SQL used:", "**Query**", "The SQL I ran:" - and nothing more than that. */
const LABEL = /^(?:the\s+)?(?:sql|query|sql\s+query|query\s+used)(?:\s+(?:used|run|executed|i\s+ran|that\s+ran))?\s*:?\s*$/i;

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

/** The plain text of a node, so `**SQL used:**` reads as `SQL used:`. */
function textOf(node: MdNode): string {
  if (typeof node.value === 'string') return node.value;
  return (node.children ?? []).map(textOf).join('');
}

function isLabelParagraph(node: MdNode): boolean {
  if (node.type !== 'paragraph') return false;
  const text = textOf(node).trim();
  // Guard on length before the regex: a long paragraph is prose whatever it
  // happens to match, and this keeps a pathological input cheap.
  return text.length <= 40 && LABEL.test(text);
}

function strip(children: MdNode[]): void {
  for (let i = children.length - 1; i > 0; i--) {
    if (children[i].type === 'code' && isLabelParagraph(children[i - 1])) {
      children.splice(i - 1, 1);
    }
  }
}

export function remarkDropCodeLabel() {
  return (tree: unknown): void => {
    const root = tree as MdNode;
    // Top level only. A label nested inside a list item is doing a different
    // job - it is part of the item's own sentence - and the code block under
    // it reads as the item's detail rather than as a footnote to the answer.
    if (Array.isArray(root.children)) strip(root.children);
  };
}
