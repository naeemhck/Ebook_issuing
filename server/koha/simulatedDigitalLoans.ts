import { readFileSync } from "node:fs";
import type { KohaDigitalLoan } from "./kohaTypes.js";

/** Deterministic in-memory store for KOHA_USE_SIMULATED patron-loan reads (tests/E2E only). */
const byPatron = new Map<number, KohaDigitalLoan[]>();
let memoryActive = false;

export function setSimulatedDigitalLoans(patronId: number, loans: KohaDigitalLoan[]) {
  memoryActive = true;
  byPatron.set(patronId, loans.map((loan) => ({ ...loan })));
}

export function clearSimulatedDigitalLoans() {
  memoryActive = false;
  byPatron.clear();
}

/** True when E2E file path is configured or an in-memory fixture was explicitly set. */
export function hasSimulatedDigitalLoanSource() {
  return Boolean(process.env.E2E_SIMULATED_DIGITAL_LOANS_PATH) || memoryActive;
}

/**
 * Optional file-backed store for cross-process E2E (server reads on every call).
 * Shape: { "<patronId>": KohaDigitalLoan[] }
 */
export function getSimulatedDigitalLoans(patronId: number): KohaDigitalLoan[] {
  const path = process.env.E2E_SIMULATED_DIGITAL_LOANS_PATH;
  if (path) {
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, KohaDigitalLoan[]>;
      return (raw[String(patronId)] ?? []).map((loan) => ({ ...loan }));
    } catch {
      return [];
    }
  }
  return (byPatron.get(patronId) ?? []).map((loan) => ({ ...loan }));
}
