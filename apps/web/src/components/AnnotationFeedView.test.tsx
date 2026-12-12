import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { AnnotationItem } from "../lib/annotations";
import { AnnotationFeedView } from "./AnnotationFeedView";
import { AnnotationText } from "./AnnotationText";

const item: AnnotationItem = {
  projectId: "01950000-0000-7000-8000-000000000301",
  testCaseId: "01950000-0000-7000-8000-000000000302",
  id: "01950000-0000-7000-8000-000000000303",
  body: "Observed **intermittent** failure",
  authorName: "Asha",
  authoredByRequester: true,
  createdAt: "2026-12-12T00:00:00.000Z",
  editedAt: null,
};

it("renders the supported inline formatting with escaped text rather than arbitrary nodes", () => {
  const markup = renderToStaticMarkup(<AnnotationText body={"**bold** *italic* `<literal>`\nNext line"} />);
  expect(markup).toContain("<strong>bold</strong>");
  expect(markup).toContain("<em>italic</em>");
  expect(markup).toContain("&lt;literal&gt;");
  expect(markup).toContain("Next line");
});

it("[SC-SEC-008] never creates HTML or active links from comment text, including inside formatting", () => {
  const markup = renderToStaticMarkup(
    <AnnotationText body={'**<script>example()</script>** [link](javascript:example()) <img src="x"> **unfinished'} />,
  );
  expect(markup).toContain("&lt;script&gt;");
  expect(markup).toContain("[link](javascript:example())");
  expect(markup).toContain("&lt;img");
  expect(markup).toContain("**unfinished");
  expect(markup).not.toMatch(/<script|<img|<a\s|href=/i);
});

const navigation = { onRetry: () => undefined, onPrevious: () => undefined, onNext: () => undefined };

it("distinguishes loading, retryable error, and empty without displaying cached rows", () => {
  expect(renderToStaticMarkup(<AnnotationFeedView state={{ kind: "loading" }} {...navigation} />)).toContain(
    'role="status"',
  );
  const error = renderToStaticMarkup(<AnnotationFeedView state={{ kind: "error" }} {...navigation} />);
  expect(error).toContain('role="alert"');
  expect(error).toContain("Retry comments");
  const empty = renderToStaticMarkup(
    <AnnotationFeedView state={{ kind: "ready", rows: [], pageNumber: 1, hasNext: false }} {...navigation} />,
  );
  expect(empty).toContain("No comments yet.");
  expect(empty).not.toContain("Next page");
});

it("shows author and edit metadata, and allows navigating only available pages", () => {
  const markup = renderToStaticMarkup(
    <AnnotationFeedView
      state={{
        kind: "ready",
        pageNumber: 2,
        hasNext: false,
        rows: [
          item,
          {
            ...item,
            id: item.projectId,
            authorName: null,
            authoredByRequester: false,
            editedAt: "2026-12-12T01:00:00.000Z",
          },
        ],
      }}
      {...navigation}
    />,
  );
  expect(markup).toContain("Asha");
  expect(markup).toContain("Former member");
  expect(markup).toContain("Edited");
  expect(markup).toContain("Page 2");
  expect(markup).toContain("Previous page");
  expect(markup).toMatch(/<button[^>]*disabled[^>]*>Next page<\/button>/);
  expect(markup).toContain("<strong>intermittent</strong>");
});

it("shows the temporary posting item and removes it when the pending state rolls back", () => {
  const state = { kind: "ready", rows: [item], pageNumber: 1, hasNext: true } as const;
  const pending = renderToStaticMarkup(
    <AnnotationFeedView state={state} pendingBody="Optimistic text" navigationDisabled {...navigation} />,
  );
  expect(pending).toContain("Optimistic text");
  expect(pending).toContain("Posting comment");
  expect(pending).toMatch(/<button[^>]*disabled[^>]*>Next page<\/button>/);
  const rolledBack = renderToStaticMarkup(<AnnotationFeedView state={state} pendingBody={null} {...navigation} />);
  expect(rolledBack).not.toContain("Optimistic text");
  expect(rolledBack).toContain("intermittent");
});
