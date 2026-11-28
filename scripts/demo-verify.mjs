/**
 * Proves verification remains available (uses verification projection directly via HTTP).
 */
const base = process.env.PUBLIC_BASE_URL ?? "http://localhost:8080";
const res = await fetch(`${base}/v1/verify/does-not-exist`);
const body = await res.json();
if (body.status !== "NOT_FOUND") {
  console.error("unexpected", body);
  process.exit(1);
}
console.log("demo:verify ok — verification endpoint answered while independent of batch approval path");
