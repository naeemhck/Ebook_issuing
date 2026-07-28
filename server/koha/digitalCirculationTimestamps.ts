/**
 * Digital Circulation timestamp normalization boundary.
 *
 * Naive plugin wire values (`YYYY-MM-DD HH:MM:SS` / `YYYY-MM-DDTHH:MM:SS`) are
 * interpreted as UTC. Offset-aware values (`Z` / `±HH:MM`) preserve their instant.
 * Host OS timezone must never change the represented instant.
 */

export class DigitalCirculationTimestampError extends Error {
  constructor(message = "Invalid Digital Circulation timestamp.") {
    super(message);
    this.name = "DigitalCirculationTimestampError";
  }
}

const NAIVE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?$/;
const OFFSET_AWARE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function normalizeFractionToMillis(fraction: string | undefined) {
  if (!fraction) return "000";
  return fraction.padEnd(3, "0").slice(0, 3);
}

function assertValidUtcWallClock(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
) {
  if (
    month < 1 || month > 12
    || day < 1 || day > 31
    || hour > 23 || minute > 59 || second > 59
  ) {
    throw new DigitalCirculationTimestampError();
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(ms)) throw new DigitalCirculationTimestampError();
  const probe = new Date(ms);
  if (
    probe.getUTCFullYear() !== year
    || probe.getUTCMonth() !== month - 1
    || probe.getUTCDate() !== day
    || probe.getUTCHours() !== hour
    || probe.getUTCMinutes() !== minute
    || probe.getUTCSeconds() !== second
  ) {
    throw new DigitalCirculationTimestampError();
  }
  return ms;
}

function normalizeOffsetToken(offset: string) {
  if (offset === "Z") return "Z";
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (!match) throw new DigitalCirculationTimestampError();
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 23 || minutes > 59) throw new DigitalCirculationTimestampError();
  return `${match[1]}${match[2]}:${match[3]}`;
}

/**
 * Normalize a Digital Circulation timestamp to canonical ISO-8601 UTC (`...Z`).
 * Fails closed on malformed, ambiguous, or impossible calendar values.
 */
export function normalizeDigitalCirculationTimestamp(value: string): string {
  if (typeof value !== "string") throw new DigitalCirculationTimestampError();
  const trimmed = value.trim();
  if (!trimmed) throw new DigitalCirculationTimestampError();

  const naive = NAIVE.exec(trimmed);
  if (naive) {
    const year = Number(naive[1]);
    const month = Number(naive[2]);
    const day = Number(naive[3]);
    const hour = Number(naive[4]);
    const minute = Number(naive[5]);
    const second = Number(naive[6]);
    const ms = assertValidUtcWallClock(year, month, day, hour, minute, second);
    const frac = normalizeFractionToMillis(naive[7]);
    return `${new Date(ms).toISOString().slice(0, 19)}.${frac}Z`;
  }

  const aware = OFFSET_AWARE.exec(trimmed);
  if (aware) {
    const year = Number(aware[1]);
    const month = Number(aware[2]);
    const day = Number(aware[3]);
    const hour = Number(aware[4]);
    const minute = Number(aware[5]);
    const second = Number(aware[6]);
    const frac = normalizeFractionToMillis(aware[7]);
    const offset = normalizeOffsetToken(aware[8]!);
    // Validate calendar digits before offset application (UTC wall for the digit fields).
    assertValidUtcWallClock(year, month, day, hour, minute, second);
    const iso =
      `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`
      + `T${pad2(hour)}:${pad2(minute)}:${pad2(second)}.${frac}${offset}`;
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed)) throw new DigitalCirculationTimestampError();
    return new Date(parsed).toISOString();
  }

  throw new DigitalCirculationTimestampError();
}

export function normalizeOptionalDigitalCirculationTimestamp(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  return normalizeDigitalCirculationTimestamp(value);
}

/** Parse a Digital Circulation timestamp to epoch milliseconds (UTC-normalized). */
export function digitalCirculationTimestampMs(value: string): number {
  const iso = normalizeDigitalCirculationTimestamp(value);
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new DigitalCirculationTimestampError();
  return ms;
}

/** Parse a Digital Circulation timestamp to a Date (UTC-normalized). */
export function digitalCirculationTimestampDate(value: string): Date {
  return new Date(digitalCirculationTimestampMs(value));
}
