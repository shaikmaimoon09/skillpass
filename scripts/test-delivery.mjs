/**
 * Moment 4 (delivery slice): WhatsApp failure → SMS fallback
 *
 * Modes:
 *   node scripts/test-delivery.mjs whatsapp-ok
 *   node scripts/test-delivery.mjs whatsapp-fail-sms-ok   (default)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import dotenv from "dotenv";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, ".env") });

const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
const modeArg = process.argv[2] ?? "whatsapp-fail-sms-ok";

async function setSimulator(whatsapp, sms) {
  const res = await fetch(`${base}/v1/simulator/mode`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ whatsapp, sms }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`simulator mode failed: ${JSON.stringify(body)}`);
  console.log("simulator mode:", body);
}

async function login(email) {
  const res = await fetch(`${base}/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "Password1!" }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(body));
  return body.token;
}

function auth(token) {
  return { authorization: `Bearer ${token}` };
}

async function tinyXlsx() {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Batch");
  sheet.addRow(["candidateId", "fullName", "phone", "attendancePercent", "theoryMarks", "practicalMarks"]);
  const id = `DLV-${Date.now().toString().slice(-6)}`;
  sheet.addRow([id, "Delivery Tester", "9876599999", 95, 80, 80]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function main() {
  if (modeArg === "whatsapp-ok") {
    await setSimulator("ok", "ok");
  } else {
    // permanent WhatsApp failure → delivery should fall back to SMS
    await setSimulator("permanent", "ok");
  }

  const centre = await login("centre@skillpass.local");
  const courses = await fetch(`${base}/v1/courses`, { headers: auth(centre) }).then((r) => r.json());
  const course = courses.items[0];

  const fd = new FormData();
  fd.append("file", new Blob([await tinyXlsx()]), "delivery.xlsx");
  fd.append("courseId", course.id);
  fd.append("courseCode", course.code);

  const created = await fetch(`${base}/v1/batches`, {
    method: "POST",
    headers: { ...auth(centre), "idempotency-key": `delivery-${Date.now()}` },
    body: fd,
  }).then(async (r) => ({ ok: r.ok, body: await r.json() }));
  if (!created.ok) throw new Error(JSON.stringify(created.body));
  const batchId = created.body.batch.id;
  console.log("batch", batchId);

  await fetch(`${base}/v1/batches/${batchId}/submit`, {
    method: "POST",
    headers: { ...auth(centre), "content-type": "application/json" },
    body: "{}",
  }).then(async (r) => {
    if (!r.ok) throw new Error(await r.text());
  });

  for (const email of ["district1@skillpass.local", "district2@skillpass.local"]) {
    const t = await login(email);
    const r = await fetch(`${base}/v1/batches/${batchId}/decisions`, {
      method: "POST",
      headers: { ...auth(t), "content-type": "application/json" },
      body: JSON.stringify({ decision: "APPROVE", reason: "delivery test" }),
    });
    if (!r.ok) throw new Error(`${email} ${await r.text()}`);
  }

  const state = await login("state@skillpass.local");
  const final = await fetch(`${base}/v1/batches/${batchId}/decisions`, {
    method: "POST",
    headers: { ...auth(state), "content-type": "application/json" },
    body: JSON.stringify({ decision: "APPROVE", reason: "delivery test final" }),
  });
  if (!final.ok) throw new Error(await final.text());
  console.log("batch approved — waiting for certificate + delivery...");

  const pool = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await pool.connect();

  let result = null;
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const jobs = await pool.query(
      `SELECT j.id, j.status, j.certificate_id, j.phone,
              (SELECT json_agg(json_build_object('channel', a.channel, 'status', a.status, 'error', a.error_code) ORDER BY a.created_at)
               FROM delivery.attempts a WHERE a.job_id = j.id) AS attempts
       FROM delivery.jobs j
       WHERE j.phone = '9876599999'
       ORDER BY j.created_at DESC
       LIMIT 1`,
    );
    const job = jobs.rows[0];
    if (!job) {
      process.stdout.write(".");
      continue;
    }
    console.log(`\njob status=${job.status} attempts=${JSON.stringify(job.attempts)}`);
    if (["DELIVERED", "EXHAUSTED"].includes(job.status) || (job.attempts || []).some((a) => a.status === "DELIVERED" || a.channel === "SMS")) {
      // wait a bit more for callback to mark DELIVERED
      if (job.status === "DELIVERED" || (job.attempts || []).some((a) => a.channel === "SMS" && ["ACCEPTED", "DELIVERED"].includes(a.status))) {
        result = job;
        if (job.status === "DELIVERED") break;
      }
    }
  }

  // final snapshot
  const finalJob = (
    await pool.query(
      `SELECT j.status,
              json_agg(json_build_object('channel', a.channel, 'status', a.status) ORDER BY a.created_at) AS attempts
       FROM delivery.jobs j
       LEFT JOIN delivery.attempts a ON a.job_id = j.id
       WHERE j.phone = '9876599999'
       GROUP BY j.id
       ORDER BY j.created_at DESC
       LIMIT 1`,
    )
  ).rows[0];

  await pool.end();
  console.log("\n=== DELIVERY TEST RESULT ===");
  console.log(finalJob);

  if (modeArg === "whatsapp-ok") {
    const ok = (finalJob?.attempts || []).some((a) => a.channel === "WHATSAPP" && ["ACCEPTED", "DELIVERED"].includes(a.status));
    if (!ok) process.exit(1);
    console.log("PASS: WhatsApp path used");
  } else {
    const waFail = (finalJob?.attempts || []).some((a) => a.channel === "WHATSAPP" && ["PERMANENT_FAILURE", "TRANSIENT_FAILURE", "FAILED"].includes(a.status));
    const sms = (finalJob?.attempts || []).some((a) => a.channel === "SMS");
    if (!waFail || !sms) {
      console.error("FAIL: expected WhatsApp failure then SMS attempt");
      process.exit(1);
    }
    console.log("PASS: WhatsApp failed and SMS fallback was used");
  }

  // reset simulator
  await setSimulator("ok", "ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
