import type { Db } from "./db";

/**
 * Ordered, append-only migrations. NEVER edit a migration that has run anywhere: add a new one.
 * SQL is kept to the common subset of MySQL 8.0 and MariaDB 10.x.
 */
export interface Migration {
  id: string;
  sql: string[];
}

const TABLE_OPTS = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

export const migrations: Migration[] = [
  {
    id: "001_users_and_sessions",
    sql: [
      `CREATE TABLE users (
         id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         email         VARCHAR(255) NOT NULL,
         full_name     VARCHAR(120) NOT NULL,
         organisation  VARCHAR(160) NULL,
         password_hash VARCHAR(100) NOT NULL,
         role          ENUM('viewer','analyst','admin') NOT NULL DEFAULT 'viewer',
         created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         last_login_at DATETIME NULL,
         PRIMARY KEY (id),
         UNIQUE KEY uq_users_email (email)
       ) ${TABLE_OPTS}`,
      // One row per sign-in. Signing out sets revoked_at, so a stolen token stops working immediately.
      `CREATE TABLE sessions (
         id          CHAR(36) NOT NULL,
         user_id     BIGINT UNSIGNED NOT NULL,
         created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         expires_at  DATETIME NOT NULL,
         revoked_at  DATETIME NULL,
         user_agent  VARCHAR(255) NULL,
         PRIMARY KEY (id),
         KEY ix_sessions_user (user_id),
         KEY ix_sessions_expires (expires_at),
         CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
       ) ${TABLE_OPTS}`,
    ],
  },
  {
    id: "002_dashboard_data",
    sql: [
      `CREATE TABLE model_runs (
         id                    INT UNSIGNED NOT NULL AUTO_INCREMENT,
         data_source           VARCHAR(80) NOT NULL,
         is_synthetic          TINYINT(1) NOT NULL DEFAULT 1,
         pilot_area            VARCHAR(160) NOT NULL,
         run_at                DATETIME NOT NULL,
         latest_dekad          DATE NOT NULL,
         forecast_target       DATE NOT NULL,
         n_zones               INT NOT NULL,
         skill_vs_climatology  DECIMAL(6,4) NULL,
         interval_coverage_80  DECIMAL(6,4) NULL,
         event_f1              DECIMAL(6,4) NULL,
         loaded_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (id)
       ) ${TABLE_OPTS}`,
      `CREATE TABLE zones (
         zone_id        VARCHAR(40) NOT NULL,
         lat            DECIMAL(9,6) NOT NULL,
         lon            DECIMAL(9,6) NOT NULL,
         cropland_frac  DECIMAL(4,3) NOT NULL DEFAULT 0,
         PRIMARY KEY (zone_id)
       ) ${TABLE_OPTS}`,
      `CREATE TABLE zone_risk (
         zone_id        VARCHAR(40) NOT NULL,
         run_id         INT UNSIGNED NOT NULL,
         obs_date       DATE NOT NULL,
         target_date    DATE NOT NULL,
         risk_class     ENUM('Normal','Watch','Alert','Severe') NOT NULL,
         risk_level     TINYINT NOT NULL,
         hazard         ENUM('none','drought','flood') NOT NULL,
         risk_score     DECIMAL(5,3) NOT NULL,
         drought_score  DECIMAL(5,3) NOT NULL,
         flood_score    DECIMAL(5,3) NOT NULL,
         ndvi_q10       DECIMAL(5,3) NOT NULL,
         ndvi_q50       DECIMAL(5,3) NOT NULL,
         ndvi_q90       DECIMAL(5,3) NOT NULL,
         fc_z           DECIMAL(6,2) NOT NULL,
         rain_ratio_30  DECIMAL(6,2) NOT NULL,
         PRIMARY KEY (zone_id),
         KEY ix_zone_risk_level (risk_level),
         CONSTRAINT fk_zone_risk_zone FOREIGN KEY (zone_id) REFERENCES zones (zone_id) ON DELETE CASCADE,
         CONSTRAINT fk_zone_risk_run FOREIGN KEY (run_id) REFERENCES model_runs (id) ON DELETE CASCADE
       ) ${TABLE_OPTS}`,
      `CREATE TABLE zone_history (
         zone_id     VARCHAR(40) NOT NULL,
         obs_date    DATE NOT NULL,
         risk_score  DECIMAL(5,3) NOT NULL,
         risk_class  ENUM('Normal','Watch','Alert','Severe') NOT NULL,
         ndvi_q50    DECIMAL(5,3) NOT NULL,
         PRIMARY KEY (zone_id, obs_date),
         CONSTRAINT fk_zone_history_zone FOREIGN KEY (zone_id) REFERENCES zones (zone_id) ON DELETE CASCADE
       ) ${TABLE_OPTS}`,
      `CREATE TABLE alerts (
         id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
         zone_id     VARCHAR(40) NOT NULL,
         risk_class  ENUM('Normal','Watch','Alert','Severe') NOT NULL,
         hazard      ENUM('none','drought','flood') NOT NULL,
         risk_score  DECIMAL(5,3) NOT NULL,
         sms_en      VARCHAR(200) NOT NULL,
         sms_sw      VARCHAR(200) NOT NULL,
         PRIMARY KEY (id),
         KEY ix_alerts_zone (zone_id),
         CONSTRAINT fk_alerts_zone FOREIGN KEY (zone_id) REFERENCES zones (zone_id) ON DELETE CASCADE
       ) ${TABLE_OPTS}`,
    ],
  },
  {
    id: "003_pending_email_verifications",
    sql: [
       `CREATE TABLE pending_registrations (
          email         VARCHAR(255) NOT NULL,
          full_name     VARCHAR(120) NOT NULL,
          organisation  VARCHAR(160) NULL,
          password_hash VARCHAR(100) NOT NULL,
          otp_hash      CHAR(64) NOT NULL,
          expires_at    DATETIME NOT NULL,
          attempts      TINYINT UNSIGNED NOT NULL DEFAULT 0,
          created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (email),
          KEY ix_pending_registrations_expires (expires_at)
        ) ${TABLE_OPTS}`,
    ],
  },
  {
    id: "004_model_evaluation_metadata",
    sql: [
      `ALTER TABLE model_runs
         ADD COLUMN model_algorithm VARCHAR(80) NOT NULL DEFAULT 'unknown',
         ADD COLUMN training_rows INT UNSIGNED NULL,
         ADD COLUMN test_rows INT UNSIGNED NULL,
         ADD COLUMN test_rmse DECIMAL(8,5) NULL,
         ADD COLUMN cv_pinball_loss DECIMAL(8,5) NULL`,
    ],
  },
];

/** Applies pending migrations in order. Safe to run on every deploy. Returns the ids it applied. */
export async function migrate(db: Db): Promise<string[]> {
  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       id VARCHAR(100) NOT NULL PRIMARY KEY,
       applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ${TABLE_OPTS}`,
  );
  const [rows] = await db.query("SELECT id FROM schema_migrations");
  const done = new Set((rows as { id: string }[]).map((r) => r.id));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    // MySQL DDL auto-commits, so a failure part-way is not rolled back: statements within a migration are
    // therefore kept small, and the migration is recorded only after all of them succeed.
    for (const stmt of m.sql) await db.query(stmt);
    await db.query("INSERT INTO schema_migrations (id) VALUES (?)", [m.id]);
    applied.push(m.id);
  }
  return applied;
}
