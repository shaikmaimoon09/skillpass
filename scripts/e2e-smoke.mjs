import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = "http://localhost:8080";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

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

const centre = await login("centre@skillpass.local");
const courses = await fetch(`${base}/v1/courses`, { headers: auth(centre) }).then((r) => r.json());
const courseId = courses.items[0].id;
const courseCode = courses.items[0].code;

const fd = new FormData();
const file = new Blob([fs.readFileSync(path.join(root, "fixtures", "sample-batch.xlsx"))], {
  type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
});
fd.append("file", file, "sample-batch.xlsx");
fd.append("courseId", courseId);
fd.append("courseCode", courseCode);

const created = await fetch(`${base}/v1/batches`, {
  method: "POST",
  headers: { ...auth(centre), "idempotency-key": `smoke-${Date.now()}` },
  body: fd,
}).then(async (r) => ({ status: r.status, body: await r.json() }));

if (created.status >= 400) throw new Error(`create failed ${JSON.stringify(created.body)}`);
const batchId = created.body.batch.id;
console.log("batch", batchId, "qualifying", created.body.batch.qualifying_count);

await fetch(`${base}/v1/batches/${batchId}/submit`, {
  method: "POST",
  headers: { ...auth(centre), "content-type": "application/json" },
  body: "{}",
}).then(async (r) => {
  if (!r.ok) throw new Error(await r.text());
});

for (const email of ["district1@skillpass.local", "district2@skillpass.local"]) {
  const token = await login(email);
  const res = await fetch(`${base}/v1/batches/${batchId}/decisions`, {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify({ decision: "APPROVE", reason: "Looks good" }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${email} ${JSON.stringify(body)}`);
  console.log(email, "->", body.state);
}

const state = await login("state@skillpass.local");
const final = await fetch(`${base}/v1/batches/${batchId}/decisions`, {
  method: "POST",
  headers: { ...auth(state), "content-type": "application/json" },
  body: JSON.stringify({ decision: "APPROVE", reason: "Final approval" }),
}).then((r) => r.json());
console.log("final", final.state);

// wait for issuance + projection
let opaque = null;
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const certs = await fetch(`${base}/v1/certificates`, { headers: auth(state) }).then((r) => r.json());
  const mine = (certs.items ?? []).filter((c) => c.course_code === courseCode && c.status === "VALID");
  if (mine.length) {
    opaque = mine[0].opaque_reference;
    console.log("certificate", mine[0].certificate_number, opaque);
    break;
  }
}
if (!opaque) throw new Error("certificate not issued in time");

const verify = await fetch(`${base}/v1/verify/${opaque}`).then((r) => r.json());
console.log("verify", verify);
if (verify.status !== "VALID") throw new Error("expected VALID");

console.log("E2E smoke OK");
