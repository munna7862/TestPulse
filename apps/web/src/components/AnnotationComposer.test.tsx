import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AnnotationComposer } from "./AnnotationComposer";

const actions = {
  onBodyChange: () => undefined,
  onSubmit: () => undefined,
  onTogglePicker: () => undefined,
  onSelectionChange: () => undefined,
};

it("exposes labeled text and an explicit mention picker without an implicit selection", () => {
  const markup = renderToStaticMarkup(
    <AnnotationComposer body="Hello @name" selected={[]} pending={false} picker={{ kind: "closed" }} {...actions} />,
  );
  expect(markup).toContain("Comment");
  expect(markup).toContain("Mention teammates");
  expect(markup).toContain("Post comment");
  expect(markup).not.toContain('type="checkbox"');
});

it("disables posting when blank or pending and retains a failed draft", () => {
  const empty = renderToStaticMarkup(
    <AnnotationComposer body="  " selected={[]} pending={false} picker={{ kind: "closed" }} {...actions} />,
  );
  expect(empty).toMatch(/<button[^>]*type="submit"[^>]*disabled[^>]*>Post comment<\/button>/);
  const failed = renderToStaticMarkup(
    <AnnotationComposer
      body="Retained draft"
      selected={[]}
      pending={false}
      error="Couldn’t post comment."
      picker={{ kind: "closed" }}
      {...actions}
    />,
  );
  expect(failed).toContain("Retained draft");
  expect(failed).toContain('role="alert"');
});

it("offers only the given scoped roster and bounds selection controls", () => {
  const teammate = {
    userId: "01950000-0000-7000-8000-000000000321",
    name: "Team member",
    email: "team@example.test",
    role: "VIEWER" as const,
    joinedAt: "2026-12-12T00:00:00.000Z",
  };
  const markup = renderToStaticMarkup(
    <AnnotationComposer
      body="Please investigate"
      selected={[]}
      pending={false}
      picker={{ kind: "ready", members: [teammate] }}
      {...actions}
    />,
  );
  expect(markup).toContain('type="checkbox"');
  expect(markup).toContain("Team member");
  expect(markup).toContain("Select up to 20 teammates");
  const full = renderToStaticMarkup(
    <AnnotationComposer
      body="Please investigate"
      selected={Array.from({ length: 20 }, (_, i) => "id-" + i)}
      pending={false}
      picker={{ kind: "ready", members: [teammate] }}
      {...actions}
    />,
  );
  expect(full).toMatch(/<input[^>]*type="checkbox"[^>]*disabled/);
});
