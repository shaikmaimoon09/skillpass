import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export async function renderCertificatePdf(input: {
  certificateNumber: string;
  candidateName: string;
  courseCode: string;
  issueDate: string;
  issuer: string;
  verifyUrl: string;
  objectKey: string;
}) {
  const storageRoot = process.env.STORAGE_PATH || "./data/certificates";
  const fullPath = path.join(storageRoot, input.objectKey);
  await fsp.mkdir(path.dirname(fullPath), { recursive: true });

  const qr = await QRCode.toDataURL(input.verifyUrl, { margin: 1, width: 180 });
  const qrBuf = Buffer.from(qr.replace(/^data:image\/png;base64,/, ""), "base64");

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const stream = fs.createWriteStream(fullPath);
    doc.pipe(stream);
    doc.fontSize(22).text("SkillPass Certificate", { align: "center" });
    doc.moveDown();
    doc.fontSize(14).text("Navodaya Skills Mission", { align: "center" });
    doc.moveDown(2);
    doc.fontSize(16).text("This certifies that", { align: "center" });
    doc.moveDown();
    doc.fontSize(20).text(input.candidateName, { align: "center", underline: true });
    doc.moveDown();
    doc.fontSize(14).text(`has successfully completed ${input.courseCode}`, { align: "center" });
    doc.moveDown(2);
    doc.fontSize(12).text(`Certificate No: ${input.certificateNumber}`);
    doc.text(`Issue date: ${input.issueDate}`);
    doc.text(`Issuer: ${input.issuer}`);
    doc.image(qrBuf, doc.page.width - 200, doc.page.height - 220, { width: 120 });
    doc.fontSize(9).text("Scan to verify", doc.page.width - 190, doc.page.height - 90);
    doc.end();
    stream.on("finish", () => resolve());
    stream.on("error", reject);
  });

  return { objectKey: input.objectKey, path: fullPath };
}
