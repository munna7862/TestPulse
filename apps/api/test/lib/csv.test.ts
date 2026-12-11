import { expect, it } from "vitest";
import { encodeCsv } from "../../src/lib/csv";

it("[SC-SEC-010] treats spreadsheet formula markers and invisible prefixes as text", () => {
  expect(encodeCsv([["=1+1", "+1", "-1", "@name", " \t=2", "\u200B@name", "＝3", "\tlabel"]])).toBe(
    `"'=1+1","'+1","'-1","'@name","' \t=2","'\u200B@name","'＝3","'\tlabel"\r\n`,
  );
});

it("quotes commas, quotes and embedded lines while keeping empty cells and UTF-8 text", () => {
  expect(
    encodeCsv([
      ["title", "note"],
      ['é, "quoted"', "line one\r\nline two"],
      [null, ""],
    ]),
  ).toBe('"title","note"\r\n"é, ""quoted""","line one\r\nline two"\r\n"",""\r\n');
});
