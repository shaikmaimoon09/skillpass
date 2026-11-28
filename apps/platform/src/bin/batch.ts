import { createBaseApp, listen } from "../create-server.js";
import { batchRoutes } from "../batch/routes.js";
import { startServiceWorkers } from "../consumers.js";
import { isMain } from "./is-main.js";

export function startBatch(port = Number(process.env.BATCH_PORT ?? 3003)) {
  const app = createBaseApp("batch-service");
  app.use(batchRoutes());
  return listen(app, port, "batch-service");
}

if (isMain(import.meta.url)) {
  startBatch();
  startServiceWorkers("batch");
}
