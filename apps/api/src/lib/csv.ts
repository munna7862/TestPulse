// Spreadsheet importers may ignore leading spaces or invisible characters before a formula.
const spreadsheetFormula = /^(?:[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|[\t\r\n])/u;

function csvCell(value: string | null): string {
  const text = value ?? "";
  const safe = spreadsheetFormula.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function encodeCsv(rows: readonly (readonly (string | null)[])[]): string {
  return rows.map((row) => row.map(csvCell).join(",") + "\r\n").join("");
}
