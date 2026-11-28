import ExcelJS from "exceljs";
import { createHash } from "node:crypto";

export type ImportRow = {
  rowNumber: number;
  candidateId: string;
  fullName: string;
  phone: string;
  attendancePercent: number;
  theoryMarks: number;
  practicalMarks: number | null;
};

export type RowError = {
  row: number;
  column: string;
  value: unknown;
  message: string;
};

const REQUIRED = ["candidateId", "fullName", "phone", "attendancePercent", "theoryMarks"] as const;

function normalizeHeader(h: string) {
  return h.trim().toLowerCase().replace(/[\s_]+/g, "");
}

const HEADER_MAP: Record<string, keyof ImportRow | "practicalMarks"> = {
  candidateid: "candidateId",
  fullname: "fullName",
  name: "fullName",
  phone: "phone",
  mobilenumber: "phone",
  attendancepercent: "attendancePercent",
  attendance: "attendancePercent",
  theorymarks: "theoryMarks",
  theory: "theoryMarks",
  practicalmarks: "practicalMarks",
  practical: "practicalMarks",
};

export async function parseSpreadsheet(buffer: Buffer): Promise<{ rows: ImportRow[]; errors: RowError[]; contentHash: string }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    return { rows: [], errors: [{ row: 0, column: "-", value: null, message: "Workbook has no sheet" }], contentHash: "" };
  }

  const headerRow = sheet.getRow(1);
  const colMap = new Map<number, string>();
  headerRow.eachCell((cell, col) => {
    const key = HEADER_MAP[normalizeHeader(String(cell.value ?? ""))];
    if (key) colMap.set(col, key);
  });

  for (const req of REQUIRED) {
    if (![...colMap.values()].includes(req)) {
      return {
        rows: [],
        errors: [{ row: 1, column: req, value: null, message: `Missing required column ${req}` }],
        contentHash: "",
      };
    }
  }

  const errors: RowError[] = [];
  const rows: ImportRow[] = [];
  const seen = new Set<string>();

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const raw: Record<string, unknown> = {};
    for (const [col, key] of colMap) {
      raw[key] = row.getCell(col).value;
    }
    if (Object.values(raw).every((v) => v === null || v === undefined || v === "")) return;

    const candidateId = String(raw.candidateId ?? "").trim();
    const fullName = String(raw.fullName ?? "").trim();
    const phone = String(raw.phone ?? "").trim();
    const attendancePercent = Number(raw.attendancePercent);
    const theoryMarks = Number(raw.theoryMarks);
    const practicalRaw = raw.practicalMarks;
    const practicalMarks =
      practicalRaw === null || practicalRaw === undefined || practicalRaw === "" ? null : Number(practicalRaw);

    const push = (column: string, value: unknown, message: string) =>
      errors.push({ row: rowNumber, column, value, message });

    if (!candidateId) push("candidateId", raw.candidateId, "candidateId is required");
    if (!fullName) push("fullName", raw.fullName, "fullName is required");
    if (!/^\+?\d{10,15}$/.test(phone)) push("phone", raw.phone, "phone must be 10-15 digits");
    if (!Number.isFinite(attendancePercent) || attendancePercent < 0 || attendancePercent > 100) {
      push("attendancePercent", raw.attendancePercent, "attendancePercent must be 0-100");
    }
    if (!Number.isFinite(theoryMarks) || theoryMarks < 0 || theoryMarks > 100) {
      push("theoryMarks", raw.theoryMarks, "theoryMarks must be 0-100");
    }
    if (practicalMarks !== null && (!Number.isFinite(practicalMarks) || practicalMarks < 0 || practicalMarks > 100)) {
      push("practicalMarks", raw.practicalMarks, "practicalMarks must be 0-100 when provided");
    }
    if (candidateId && seen.has(candidateId)) {
      push("candidateId", candidateId, "duplicate candidateId in file");
    }
    seen.add(candidateId);

    if (!errors.some((e) => e.row === rowNumber)) {
      rows.push({
        rowNumber,
        candidateId,
        fullName,
        phone,
        attendancePercent,
        theoryMarks,
        practicalMarks,
      });
    }
  });

  const contentHash = createHash("sha256").update(buffer).digest("hex");
  return { rows, errors, contentHash };
}
