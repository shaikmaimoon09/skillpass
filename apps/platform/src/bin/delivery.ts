import { createBaseApp, listen } from "../create-server.js";
import { deliveryRoutes } from "../delivery/routes.js";
import { startServiceWorkers } from "../consumers.js";
import { isMain } from "./is-main.js";

export function startDelivery(port = Number(process.env.DELIVERY_PORT ?? 3005)) {
  const app = createBaseApp("delivery-service");
  app.use(deliveryRoutes());
  return listen(app, port, "delivery-service");
}

if (isMain(import.meta.url)) {
  startDelivery();
  startServiceWorkers("delivery");
}
