import { getPool } from "../db.js";
import { seedIdentity } from "../identity/service.js";
import { seedRules } from "../rules/service.js";
import { createWebhookSubscription } from "../verification/service.js";
import { logger } from "@skillpass/shared";

async function main() {
  const pool = getPool();
  await seedIdentity(pool);
  const { courseId } = await seedRules(pool);

  // Demo webhook subscription for partner
  const existing = await pool.query(`SELECT id FROM verify.webhook_subscriptions LIMIT 1`);
  if (!existing.rowCount) {
    await createWebhookSubscription(
      pool,
      "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1",
      process.env.PARTNER_WEBHOOK_URL ?? "http://localhost:3007/partner/webhook",
      "whsec_demo_partner_secret",
    );
  }

  await pool.query(
    `INSERT INTO batch.workflow_config (key, value) VALUES ('qualityThreshold', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ threshold: Number(process.env.QUALITY_BATCH_THRESHOLD ?? 50) })],
  );

  logger.info("seed_complete", { courseId });
  console.log(`
Demo users (password: Password1!):
  centre@skillpass.local
  district1@skillpass.local
  district2@skillpass.local
  quality@skillpass.local
  state@skillpass.local
Partner API key: sp_demo_partner_key_0001
Course: ELC-101 (${courseId})
`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
