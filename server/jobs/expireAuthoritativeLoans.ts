import { randomUUID } from "node:crypto";
import type { KohaDigitalCirculationClient } from "../koha/KohaDigitalCirculationClient.js";
import { synchronizeCanonicalExpiredLoans } from "../services/digitalLoanSyncService.js";

export type AuthoritativeExpiryJobState = {
  enabled: boolean;
  running: boolean;
  lastRun: null | {
    correlationId: string;
    scannedCount: number;
    expiredCount: number;
    skippedCount: number;
    synchronizedCount: number;
    outcome: "SUCCESS" | "SKIPPED" | "FAILED";
  };
};

/** Single-process single flight; the plugin owns the cross-instance named lock. */
export function startAuthoritativeLoanExpiryJob(input: {
  enabled: boolean;
  intervalMs: number;
  client: Pick<KohaDigitalCirculationClient, "getLifecycleCapabilities" | "expireDigitalLoans">;
  runImmediately?: boolean;
}) {
  const state: AuthoritativeExpiryJobState = { enabled: input.enabled, running: false, lastRun: null };
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const runOnce = async () => {
    if (stopped || !state.enabled || state.running) return;
    state.running = true;
    const correlationId = randomUUID();
    try {
      const capability = await input.client.getLifecycleCapabilities();
      if (!capability.automaticExpiryEnabled) {
        state.lastRun = { correlationId, scannedCount: 0, expiredCount: 0, skippedCount: 0, synchronizedCount: 0, outcome: "SKIPPED" };
        return;
      }
      const result = await input.client.expireDigitalLoans(correlationId);
      if (result.ok === false) {
        state.lastRun = { correlationId, scannedCount: 0, expiredCount: 0, skippedCount: 0, synchronizedCount: 0, outcome: "FAILED" };
        console.warn("AUTHORITATIVE_EXPIRY_RESULT", { correlationId, code: result.code });
        return;
      }
      const synchronizedCount = await synchronizeCanonicalExpiredLoans(result.response.loans);
      state.lastRun = {
        correlationId,
        scannedCount: result.response.scanned_count,
        expiredCount: result.response.expired_count,
        skippedCount: result.response.skipped_count,
        synchronizedCount,
        outcome: "SUCCESS",
      };
      console.info("AUTHORITATIVE_EXPIRY_RESULT", state.lastRun);
    } catch {
      state.lastRun = { correlationId, scannedCount: 0, expiredCount: 0, skippedCount: 0, synchronizedCount: 0, outcome: "FAILED" };
      console.warn("AUTHORITATIVE_EXPIRY_RESULT", { correlationId, code: "EXPIRY_JOB_FAILED" });
    } finally {
      state.running = false;
    }
  };

  if (input.enabled) {
    timer = setInterval(() => void runOnce(), input.intervalMs);
    timer.unref?.();
    if (input.runImmediately !== false) void runOnce();
  }
  return {
    state,
    runOnce,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}
