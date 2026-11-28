import { createBaseApp, listen } from "../create-server.js";
import { certificateRoutes } from "../certificate/routes.js";
import { startServiceWorkers } from "../consumers.js";
import { isMain } from "./is-main.js";

export function startCertificate(port = Number(process.env.CERTIFICATE_PORT ?? 3004)) {
  const app = createBaseApp("certificate-service");
  app.use(certificateRoutes());
  return listen(app, port, "certificate-service");
}

if (isMain(import.meta.url)) {
  startCertificate();
  startServiceWorkers("certificate");
}
