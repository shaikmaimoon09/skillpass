import { PostgresEventBus, InMemoryEventBus, type EventBus } from "@skillpass/messaging";
import { getPool } from "./db.js";

let bus: EventBus | null = null;

export function getEventBus(): EventBus {
  if (bus) return bus;
  if (process.env.EVENT_BUS === "memory") {
    bus = new InMemoryEventBus();
  } else {
    bus = new PostgresEventBus(getPool());
  }
  return bus;
}
