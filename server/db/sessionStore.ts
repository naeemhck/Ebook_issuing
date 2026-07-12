import connectPgSimple from "connect-pg-simple";
import session from "express-session";
import pg from "pg";
import type { AppConfig } from "../config.js";

export function createSessionInfrastructure(config: AppConfig) {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: config.databasePoolMax, ssl: config.databaseSsl ? { rejectUnauthorized: false } : false });
  const PgStore = connectPgSimple(session);
  return { pool, store: new PgStore({ pool, tableName: config.sessionTableName, createTableIfMissing: false }) };
}
