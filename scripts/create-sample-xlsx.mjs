import ExcelJS from "exceljs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
fs.mkdirSync(dir, { recursive: true });

const wb = new ExcelJS.Workbook();
const sheet = wb.addWorksheet("Batch");
sheet.addRow(["candidateId", "fullName", "phone", "attendancePercent", "theoryMarks", "practicalMarks"]);
sheet.addRow(["NSM-1001", "Asha Verma", "9876500001", 92, 78, 81]);
sheet.addRow(["NSM-1002", "Ravi Kumar", "9876500002", 88, 66, 70]);
sheet.addRow(["NSM-1003", "Meera Iyer", "9876500003", 70, 40, 55]); // fails rules
const out = path.join(dir, "sample-batch.xlsx");
await wb.xlsx.writeFile(out);
console.log("wrote", out);
