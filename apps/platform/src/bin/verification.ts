import { createBaseApp, listen } from "../create-server.js";
import { verificationRoutes } from "../verification/routes.js";
import { startServiceWorkers } from "../consumers.js";
import { isMain } from "./is-main.js";

export function startVerification(port = Number(process.env.VERIFICATION_PORT ?? 3006)) {
  const app = createBaseApp("verification-service");
  app.use(verificationRoutes());
  return listen(app, port, "verification-service");
}

if (isMain(import.meta.url)) {
  startVerification();
  startServiceWorkers("verification");
}
