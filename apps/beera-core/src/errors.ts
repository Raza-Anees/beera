// One clear error type per kind of failure, each with a plain-words "what to do" line.
import type { StageError } from "@beera/shared";

type Kind = StageError["kind"];

const HINTS: Record<Kind, string> = {
  tool_missing: "Install the tool, or set its path in Settings > Tools, then retry the stage.",
  tool_failed: "Open the stage log to see what the tool printed, then retry the stage.",
  qc_failed: "Open the QC report. The stage that caused it is retried automatically up to 2 times.",
  api_limit: "The platform's limit is reached. The job waits and tries again later.",
  auth_expired: "Reconnect the account in Settings > Accounts.",
  out_of_budget: "The monthly Claude budget is used up. Raise it in Settings or wait for next month.",
  timeout: "The stage took longer than its time limit. Retry it, or raise the limit in Settings.",
  cancelled: "The job was cancelled. Retry a stage to continue it.",
  bad_input: "Something in the job's input is wrong. Fix it and start a new job.",
  internal: "Something went wrong inside Beera. Open the stage log and report it.",
};

const RETRYABLE: Record<Kind, boolean> = {
  tool_missing: false, tool_failed: true, qc_failed: true, api_limit: true, auth_expired: false,
  out_of_budget: false, timeout: true, cancelled: false, bad_input: false, internal: false,
};

export class BeeraError extends Error {
  kind: Kind;
  hint: string;
  retryable: boolean;
  /** the quality checks: re-run this earlier stage, telling it which checks failed */
  sendBack?: { target: string; checks: string[] };

  constructor(kind: Kind, message: string, opts: { hint?: string; retryable?: boolean; sendBack?: { target: string; checks: string[] } } = {}) {
    super(message);
    this.name = "BeeraError";
    this.kind = kind;
    this.hint = opts.hint ?? HINTS[kind];
    this.retryable = opts.retryable ?? RETRYABLE[kind];
    this.sendBack = opts.sendBack;
  }

  toJSON(): StageError {
    return { kind: this.kind, message: this.message, hint: this.hint, retryable: this.retryable };
  }
}

export function toStageError(e: unknown): StageError {
  if (e instanceof BeeraError) return e.toJSON();
  const message = e instanceof Error ? e.message : String(e);
  return { kind: "internal", message, hint: HINTS.internal, retryable: false };
}
