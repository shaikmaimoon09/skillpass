export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code?: string;
  errors?: unknown;
  requestId?: string;
};

export function problem(
  status: number,
  title: string,
  opts: Partial<ProblemDetails> = {},
): ProblemDetails {
  return {
    type: `https://skillpass.local/problems/${opts.code ?? status}`,
    title,
    status,
    ...opts,
  };
}

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly errors?: unknown;

  constructor(status: number, title: string, opts: { code?: string; detail?: string; errors?: unknown } = {}) {
    super(opts.detail ?? title);
    this.status = status;
    this.code = opts.code;
    this.errors = opts.errors;
  }

  toProblem(requestId?: string): ProblemDetails {
    return problem(this.status, this.message, {
      code: this.code,
      detail: this.message,
      errors: this.errors,
      requestId,
    });
  }
}
