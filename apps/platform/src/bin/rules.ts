import { createBaseApp, listen } from "../create-server.js";
import { rulesRoutes } from "../rules/routes.js";
import { startServiceWorkers } from "../consumers.js";
import { isMain } from "./is-main.js";

export function startRules(port = Number(process.env.RULES_PORT ?? 3002)) {
  const app = createBaseApp("rules-service");
  app.use(rulesRoutes());
  return listen(app, port, "rules-service");
}

if (isMain(import.meta.url)) {
  startRules();
  startServiceWorkers("rules");
}
