export class KohaError extends Error {
  constructor(public code: "KOHA_UNAVAILABLE" | "KOHA_OAUTH_ERROR" | "KOHA_PERMISSION_DENIED" | "KOHA_ENDPOINT_NOT_FOUND" | "KOHA_CONFIGURATION_ERROR" | "INVALID_CREDENTIALS" | "PASSWORD_EXPIRED" | "KOHA_PATRON_AUTH_ENDPOINT_FORBIDDEN" | "KOHA_PUBLIC_API_DISABLED" | "KOHA_AUTH_RESPONSE_INVALID", message: string, public status?: number) {
    super(message);
    this.name = "KohaError";
  }
}
