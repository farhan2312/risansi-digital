'use client';

import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { remarkNumericAlign } from './remarkNumericAlign';

/**
 * One answer from the agent, rendered.
 *
 * The agent writes GitHub-flavoured markdown: mostly tables, with bold, lists,
 * inline code and the occasional fenced block of the SQL it ran. remark-gfm is
 * the part that makes a table a table — without it the answer arrives as rows
 * of pipes — and it brings strikethrough and autolinks with it.
 *
 * No rehype-raw, and no dangerouslySetInnerHTML. The answer is written by a
 * language model, and raw HTML from a language model has no business being
 * parsed inside the portal. Anything it writes as HTML shows as text, which is
 * the right outcome. (The <artifact> blocks it wraps around chart data are
 * already removed server-side by stripArtifacts.)
 *
 * The look of all this lives in the .asst-md block in globals.css.
 */

// A five- or six-column pipeline breakdown is wider than the bubble, so it
// scrolls sideways inside this wrapper rather than stretching the page. The
// scroll goes on a wrapper around the table rather than on the table itself,
// which leaves the table a table: its borders collapse and a striped row is a
// whole row.
const COMPONENTS: Components = {
  table: ({ children }) => (
    <div className="asst-md-scroll">
      <table>{children}</table>
    </div>
  ),
};

const PLUGINS = [remarkGfm, remarkNumericAlign];

export function AssistantAnswer({ markdown }: { markdown: string }) {
  return (
    <div className="asst-md" style={{ fontSize: 13.5, color: 'var(--fg)', lineHeight: 1.6 }}>
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
