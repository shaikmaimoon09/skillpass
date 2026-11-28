import { describe, expect, it } from "vitest";
import { evaluateRule } from "../rules/engine.js";

describe("rule engine", () => {
  const definition = {
    all: [
      { field: "attendancePercent" as const, operator: ">=" as const, value: 80 },
      { field: "theoryMarks" as const, operator: ">=" as const, value: 50 },
      { field: "practicalMarks" as const, operator: ">=" as const, value: 60, optional: true },
    ],
  };

  it("explains pass and fail", () => {
    const pass = evaluateRule(definition, { attendancePercent: 90, theoryMarks: 70, practicalMarks: 65 });
    expect(pass.qualifies).toBe(true);
    expect(pass.explanations).toHaveLength(3);

    const fail = evaluateRule(definition, { attendancePercent: 70, theoryMarks: 70, practicalMarks: 65 });
    expect(fail.qualifies).toBe(false);
    expect(fail.explanations[0]?.passed).toBe(false);
  });

  it("skips optional missing practical", () => {
    const result = evaluateRule(definition, { attendancePercent: 90, theoryMarks: 70, practicalMarks: null });
    expect(result.qualifies).toBe(true);
    expect(result.explanations[2]?.skipped).toBe(true);
  });
});
