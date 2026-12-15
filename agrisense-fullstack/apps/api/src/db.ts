import mysql, { type Pool, type PoolOptions } from "mysql2/promise";
import type { Config } from "./config";

export type Db = Pool;

export function createPool(cfg: Config): Db {
  const opts: PoolOptions = {
    host: cfg.DB_HOST,
    port: cfg.DB_PORT,
    user: cfg.DB_USER,
    password: cfg.DB_PASSWORD,
    database: cfg.DB_NAME,
    waitForConnections: true,
    connectionLimit: cfg.DB_POOL_SIZE,
    charset: "utf8mb4",
    timezone: "Z", // store and read all DATETIME values as UTC
    dateStrings: ["DATE"], // DATE columns come back as "YYYY-MM-DD", no timezone shifting
    decimalNumbers: true, // DECIMAL columns come back as numbers, not strings
    namedPlaceholders: false,
    // Azure Database for MySQL enforces TLS. The CA bundle for Azure is trusted by Node's defaults.
    ssl: cfg.DB_SSL ? { minVersion: "TLSv1.2", rejectUnauthorized: true } : undefined,
  };
  return mysql.createPool(opts);
}

export async function pingDb(db: Db): Promise<boolean> {
  try {
    await db.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
