import React, { type ReactNode } from "react";

/**
 * Restricted inline Markdown. Unrecognized syntax stays plain text; only these three
 * elements can be created. No parsed HTML, links, attributes, or user-controlled URLs.
 */
export function AnnotationText({ body }: { body: string }) {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  const pattern = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/gu;

  for (const match of body.matchAll(pattern)) {
    const index = match.index;
    if (index > cursor) nodes.push(body.slice(cursor, index));
    const [, bold, italic, code] = match;
    if (bold !== undefined) nodes.push(<strong key={index}>{bold}</strong>);
    else if (italic !== undefined) nodes.push(<em key={index}>{italic}</em>);
    else if (code !== undefined)
      nodes.push(
        <code key={index} className="rounded bg-muted px-1">
          {code}
        </code>,
      );
    cursor = index + match[0].length;
  }
  if (cursor < body.length) nodes.push(body.slice(cursor));

  return <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">{nodes}</div>;
}
