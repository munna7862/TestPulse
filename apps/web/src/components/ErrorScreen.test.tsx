import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import AppError from "../app/(app)/error";
import GlobalError from "../app/global-error";

vi.mock("../app/globals.css", () => ({}));

it("[SC-UX-004] shows a friendly error with a retry and never the internal error text", () => {
  const error = Object.assign(new Error('relation "TestRun" does not exist at db.internal:5432'), {
    digest: "4231970512",
  });
  const html = renderToStaticMarkup(<AppError error={error} reset={() => undefined} />);
  expect(html).toContain("Something went wrong");
  expect(html).toContain("Try again");
  expect(html).toContain('href="/runs"');
  expect(html).toContain("Reference: 4231970512");
  expect(html).not.toContain("does not exist");
  expect(html).not.toContain("db.internal");
});

it("[SC-UX-004] the root fallback renders a whole document without the error text or a reference it lacks", () => {
  const html = renderToStaticMarkup(<GlobalError error={new Error("secret stack detail")} reset={() => undefined} />);
  expect(html).toMatch(/^<html lang="en">/u);
  expect(html).toContain("TestPulse couldn’t load.");
  expect(html).not.toContain("secret stack detail");
  expect(html).not.toContain("Reference:");
});
