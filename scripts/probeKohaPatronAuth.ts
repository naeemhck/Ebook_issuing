import "dotenv/config";
import { loadConfig } from "../server/config.js";
import { KohaClient } from "../server/koha/KohaClient.js";
import { KohaError } from "../server/koha/kohaErrors.js";

const identifier = process.env.KOHA_TEST_PATRON_IDENTIFIER?.trim();
const password = process.env.KOHA_TEST_PATRON_PASSWORD;
if (!identifier || !password) throw new Error("Set KOHA_TEST_PATRON_IDENTIFIER and KOHA_TEST_PATRON_PASSWORD locally before running this probe.");
const baseConfig = loadConfig();
const lookupClient = new KohaClient(baseConfig);
let identifierType: "cardnumber" | "userid" = "cardnumber";
let patron = await lookupClient.findPatronByCardnumber(identifier);
if (!patron) { identifierType = "userid"; patron = await lookupClient.findPatronByUserid(identifier); }
if (!patron) { console.log(JSON.stringify({ outcome: "PATRON_NOT_FOUND" })); process.exit(1); }
const patronId = String(patron.patron_id);
const paths = process.env.KOHA_PROBE_COMPARE_PATHS === "true"
  ? [baseConfig.patronVerifyPath, "/patrons/{patronId}", "/patrons/{patronId}/holds", "/public/patrons/{patronId}/holds"].filter((path, index, all) => all.indexOf(path) === index)
  : [baseConfig.patronVerifyPath];
for (const patronVerifyPath of paths) {
  try {
    const valid = await new KohaClient({ ...baseConfig, patronVerifyPath }).verifyPatronCredentials({ identifier, identifierType, password, patronId });
    console.log(JSON.stringify({ patronId, path: patronVerifyPath.replace("{patronId}", patronId), outcome: valid ? "VALID_PATRON_AUTH" : "INVALID_PASSWORD" }));
  } catch (error) {
    const outcome = error instanceof KohaError ? ({ INVALID_CREDENTIALS:"INVALID_PASSWORD", PASSWORD_EXPIRED:"PASSWORD_EXPIRED", KOHA_PATRON_AUTH_ENDPOINT_FORBIDDEN:"ENDPOINT_REQUIRES_STAFF_PERMISSION", KOHA_ENDPOINT_NOT_FOUND:"ENDPOINT_NOT_FOUND", KOHA_PUBLIC_API_DISABLED:"PUBLIC_API_DISABLED", KOHA_UNAVAILABLE:"NETWORK_ERROR" } as Record<string,string>)[error.code] ?? error.code : "NETWORK_ERROR";
    console.log(JSON.stringify({ patronId, path: patronVerifyPath.replace("{patronId}", patronId), status: error instanceof KohaError ? error.status : undefined, outcome }));
  }
}
