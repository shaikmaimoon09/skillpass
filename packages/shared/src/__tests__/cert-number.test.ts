import { describe, expect, it } from "vitest";
import { generateCertificateNumber } from "../cert-number.js";

describe("generateCertificateNumber", () => {
  it("uses Crockford-like alphabet and year prefix", () => {
    const n = generateCertificateNumber(new Date("2026-01-01T00:00:00Z"));
    expect(n).toMatch(/^SP-2026-[0-9A-HJKMNP-TV-Z]{10}$/);
  });

  it("produces unique values", () => {
    const set = new Set(Array.from({ length: 50 }, () => generateCertificateNumber()));
    expect(set.size).toBe(50);
  });
});
