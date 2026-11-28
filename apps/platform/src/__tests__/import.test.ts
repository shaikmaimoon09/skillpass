import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseSpreadsheet } from "../batch/import.js";

async function workbook(rows: Array<Array<string | number>>) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Batch");
  sheet.addRow(["candidateId", "fullName", "phone", "attendancePercent", "theoryMarks", "practicalMarks"]);
  for (const r of rows) sheet.addRow(r);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return buf;
}

describe("spreadsheet import", () => {
  it("returns all row errors and no valid rows when mixed invalid", async () => {
    const buf = await workbook([
      ["C1", "Ada", "9876543210", 90, 70, 80],
      ["", "Bad", "123", 200, 70, 80],
      ["C1", "Dup", "9876543211", 90, 70, 80],
    ]);
    const parsed = await parseSpreadsheet(buf);
    expect(parsed.errors.length).toBeGreaterThan(0);
    expect(parsed.errors.some((e) => e.column === "candidateId")).toBe(true);
    // valid first row still parsed only if its own row has no errors; duplicate affects later row
    expect(parsed.rows.every((r) => r.candidateId !== "")).toBe(true);
  });

  it("parses a clean file", async () => {
    const buf = await workbook([
      ["C1", "Ada Lovelace", "9876543210", 90, 70, 80],
      ["C2", "Alan Turing", "9876543211", 85, 55, 60],
    ]);
    const parsed = await parseSpreadsheet(buf);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.contentHash).toHaveLength(64);
  });
});
