"use client";

import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkDropCodeLabel, remarkNumericAlign } from "@/lib/assistant-remark";

/**
 * One answer from the agent: GitHub-flavoured markdown (tables, lists, the SQL
 * it ran). No raw HTML is ever parsed — a model's answer shows any HTML as
 * text. Wide tables scroll inside the bubble; the SQL folds away under "How
 * this was worked out". The look is .asst-md in globals.css.
 */
const COMPONENTS: Components = {
  table: ({ children }) => (
    <div className="asst-md-scroll">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => (
    <details className="asst-md-how">
      <summary>How this was worked out</summary>
      <pre>{children}</pre>
    </details>
  ),
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

const PLUGINS = [remarkGfm, remarkDropCodeLabel, remarkNumericAlign];

export function AssistantAnswer({ markdown }: { markdown: string }) {
  return (
    <div className="asst-md text-sm leading-relaxed text-foreground">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
