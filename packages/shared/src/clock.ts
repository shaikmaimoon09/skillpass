export interface Clock {
  now(): Date;
  advance?(ms: number): void;
}

export class SystemClock implements Clock {
  now() {
    return new Date();
  }
}

/** Deterministic clock for SLA/delegation tests */
export class FakeClock implements Clock {
  private current: Date;
  constructor(start = new Date("2026-11-28T08:00:00.000Z")) {
    this.current = start;
  }
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
  set(date: Date) {
    this.current = new Date(date);
  }
}

let activeClock: Clock = new SystemClock();

export function getClock(): Clock {
  return activeClock;
}

export function setClock(clock: Clock) {
  activeClock = clock;
}
