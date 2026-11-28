import { startSimulators } from "../simulators/app.js";
import { isMain } from "./is-main.js";

if (isMain(import.meta.url)) {
  startSimulators();
}
