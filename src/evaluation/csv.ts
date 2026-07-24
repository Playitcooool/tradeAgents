export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      if (row.some((item) => item.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  if (quoted) throw new Error("Invalid CSV: unclosed quoted field");
  row.push(field);
  if (row.some((item) => item.length > 0)) rows.push(row);
  return rows;
}

export function rowsToRecords(input: string): Array<Record<string, string>> {
  const rows = parseCsv(input.replace(/^\uFEFF/, ""));
  const headers = rows.shift()?.map((header) => header.trim().toLowerCase());
  if (!headers || headers.length === 0) return [];
  if (new Set(headers).size !== headers.length) {
    throw new Error("Invalid CSV: duplicate headers");
  }
  return rows.map((row, rowIndex) => {
    if (row.length > headers.length) {
      throw new Error(`Invalid CSV: row ${rowIndex + 2} has too many fields`);
    }
    return Object.fromEntries(headers.map((header, index) => [header, row[index]?.trim() ?? ""]));
  });
}
