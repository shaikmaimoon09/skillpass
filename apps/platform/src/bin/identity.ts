import { createBaseApp, listen } from "../create-server.js";
import { identityRoutes } from "../identity/routes.js";
import { startServiceWorkers } from "../consumers.js";
import { isMain } from "./is-main.js";

export function startIdentity(port = Number(process.env.IDENTITY_PORT ?? 3001)) {
  const app = createBaseApp("identity-service");
  app.use(identityRoutes());
  return listen(app, port, "identity-service");
}

if (isMain(import.meta.url)) {
  startIdentity();
  startServiceWorkers("identity");
}
