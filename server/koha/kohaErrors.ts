export class KohaError extends Error {
  constructor(public code: "KOHA_UNAVAILABLE" | "KOHA_CONFIGURATION_ERROR" | "INVALID_CREDENTIALS", message: string, public status?: number) {
    super(message);
    this.name = "KohaError";
  }
}
