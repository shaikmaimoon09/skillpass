import { startSimulators } from "../simulators/app.js";
import { startIdentity } from "./identity.js";
import { startRules } from "./rules.js";
import { startBatch } from "./batch.js";
import { startCertificate } from "./certificate.js";
import { startDelivery } from "./delivery.js";
import { startVerification } from "./verification.js";
import { startGateway } from "./gateway.js";
import { startServiceWorkers } from "../consumers.js";

startSimulators();
startIdentity();
startRules();
startBatch();
startCertificate();
startDelivery();
startVerification();
startGateway();
startServiceWorkers("all");
