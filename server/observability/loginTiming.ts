import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

type SafeDetails = Record<string, string | number | boolean | null | undefined>;

function durationSince(startedAt: number) {
  return Math.round((performance.now() - startedAt) * 100) / 100;
}

function safeErrorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "OPERATION_FAILED";
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : "OPERATION_FAILED";
}

export class LoginTiming {
  readonly correlationId = randomUUID();
  private readonly requestStartedAt = performance.now();
  private responseLogged = false;

  constructor(private readonly flow: "PATRON" | "LIBRARIAN") {
    this.event("LOGIN_REQUEST_RECEIVED");
  }

  event(event: string, details: SafeDetails = {}) {
    console.info("AUTH_LOGIN_TIMING", {
      correlationId: this.correlationId,
      flow: this.flow,
      event,
      totalMs: durationSince(this.requestStartedAt),
      ...details
    });
  }

  async measure<T>(stage: string, operation: () => Promise<T> | T): Promise<T> {
    const stageStartedAt = performance.now();
    this.event(`${stage}_STARTED`);
    try {
      const result = await operation();
      this.event(`${stage}_COMPLETED`, { durationMs: durationSince(stageStartedAt) });
      return result;
    } catch (error) {
      this.event(`${stage}_FAILED`, { durationMs: durationSince(stageStartedAt), errorCode: safeErrorCode(error) });
      throw error;
    }
  }

  response(status: number) {
    if (this.responseLogged) return;
    this.responseLogged = true;
    this.event("LOGIN_RESPONSE_SENT", { status });
  }
}

export type LoginTimingSink = Pick<LoginTiming, "event" | "measure">;
