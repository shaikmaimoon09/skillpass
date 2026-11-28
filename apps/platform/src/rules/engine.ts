export type RuleCondition = {
  field: "attendancePercent" | "theoryMarks" | "practicalMarks";
  operator: ">=" | ">" | "<=" | "<" | "==";
  value: number;
  optional?: boolean;
};

export type RuleDefinition = {
  all: RuleCondition[];
};

export type CandidateFacts = {
  attendancePercent: number;
  theoryMarks: number;
  practicalMarks?: number | null;
};

export type ConditionExplanation = {
  field: string;
  operator: string;
  expected: number;
  actual: number | null;
  optional?: boolean;
  passed: boolean;
  skipped?: boolean;
  message: string;
};

function compare(actual: number, operator: RuleCondition["operator"], expected: number) {
  switch (operator) {
    case ">=":
      return actual >= expected;
    case ">":
      return actual > expected;
    case "<=":
      return actual <= expected;
    case "<":
      return actual < expected;
    case "==":
      return actual === expected;
  }
}

export function evaluateRule(definition: RuleDefinition, facts: CandidateFacts) {
  const explanations: ConditionExplanation[] = [];
  for (const cond of definition.all) {
    const actualRaw = facts[cond.field];
    if ((actualRaw === null || actualRaw === undefined) && cond.optional) {
      explanations.push({
        field: cond.field,
        operator: cond.operator,
        expected: cond.value,
        actual: null,
        optional: true,
        passed: true,
        skipped: true,
        message: `${cond.field} optional and not provided — skipped`,
      });
      continue;
    }
    const actual = Number(actualRaw);
    const passed = compare(actual, cond.operator, cond.value);
    explanations.push({
      field: cond.field,
      operator: cond.operator,
      expected: cond.value,
      actual,
      optional: cond.optional,
      passed,
      message: passed
        ? `${cond.field} ${actual} ${cond.operator} ${cond.value}`
        : `${cond.field} ${actual} failed ${cond.operator} ${cond.value}`,
    });
  }
  const qualifies = explanations.every((e) => e.passed);
  return { qualifies, explanations };
}

export function validateRuleDefinition(def: unknown): RuleDefinition {
  if (!def || typeof def !== "object" || !("all" in def) || !Array.isArray((def as any).all)) {
    throw new Error("Rule definition must be { all: Condition[] }");
  }
  const all = (def as any).all as RuleCondition[];
  for (const c of all) {
    if (!["attendancePercent", "theoryMarks", "practicalMarks"].includes(c.field)) {
      throw new Error(`Invalid field ${c.field}`);
    }
    if (![">=", ">", "<=", "<", "=="].includes(c.operator)) {
      throw new Error(`Invalid operator ${c.operator}`);
    }
    if (typeof c.value !== "number") throw new Error("value must be number");
  }
  return { all };
}
