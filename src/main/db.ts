/**
 * @file src/main/db.ts — In-process SQLite (sql.js) database persistence for ARRL radiograms, book messages, handling logs, and settings.
 * @project W5CDN NTS Traffic Manager (w5cdn-nts-traffic)
 * @author Eden Blackfoot-Hare (Eden Hare), W5CDN
 * @copyright Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.
 * @license GPL-3.0-only
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */
import fs from "node:fs";
import path from "node:path";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import {
  type NtsPrintLayout,
  type PanelLayoutEntry,
  SUITE_PREFERENCE_GROUPS,
  buildSqliteBackupZip,
  clampCallsignFontSize,
  clampUiFontSize,
  cleanSingleLine,
  cleanUpper,
  computeArrlCheck,
  computeHxbExpiryIso,
  currentUtcCompact,
  currentUtcDateShort,
  deleteRadiogramFile,
  detectInstallMode,
  normalizeArrlHx,
  parseArrlRadiogramFileText,
  parseHxFlags,
  readSharedSuitePreferences,
  resolveCockpitTheme,
  resolveMonoFont,
  resolveUiFont,
  restoreSqliteBackupZip,
  sanitizeSuitePanelLayout,
  syncRadiogramToFolder,
  utcNowIso,
  writeSharedSuitePreferences,
} from "w5cdn-suite-core";
import type {
  AppSettings,
  BookCreateInput,
  BpqNtsType,
  CallsignLookupResult,
  DigitalMethod,
  HandlingLogEntry,
  MonthlySarStats,
  OperatorCacheEntry,
  QrzVerificationStatus,
  QueueCounts,
  QueueView,
  Radiogram,
  RadiogramBook,
  RadiogramInput,
  SettingsUpdatePatch,
} from "../shared/types";

interface SharedQrzCredentialsPayload {
  qrz_user: string;
  qrz_pass: string;
  qrz_status: QrzVerificationStatus;
  updated_at: string;
}

interface SharedDigitalRoutingPayload {
  packet_enabled: boolean;
  winlink_enabled: boolean;
  method: DigitalMethod;
  default_to: string;
  bpq_host: string;
  bpq_port: number;
  bpq_bbs_cmd: string;
  bpq_user: string;
  bpq_pass: string;
  bpq_nts_type: BpqNtsType;
  bpq_wl_prefix: string;
  bpq_webmail_url: string;
  pat_url: string;
  outbox_dir: string;
  updated_at: string;
}

export const APP_VERSION = "0.4.1";
export const APP_NAME = "W5CDN NTS Traffic Manager";
export const UPDATE_REPO = "edenhare/w5cdn-nts-traffic";

export const DEFAULT_NTS_PANEL_LAYOUT: Record<string, PanelLayoutEntry> = {
  queues: { visible: true, position: "left" },
  detail: { visible: true, position: "right" },
  vfo: { visible: true },
  footer: { visible: true },
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operators (
  callsign TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city_state_zip TEXT NOT NULL DEFAULT '',
  qth TEXT NOT NULL DEFAULT '',
  grid TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'none',
  cached_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS radiogram_books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  precedence TEXT NOT NULL DEFAULT 'R',
  hx TEXT NOT NULL DEFAULT '',
  station_of_origin TEXT NOT NULL,
  place_of_origin TEXT NOT NULL DEFAULT '',
  time_filed TEXT NOT NULL DEFAULT '',
  date_filed TEXT NOT NULL DEFAULT '',
  message_text TEXT NOT NULL,
  signature TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS radiograms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER REFERENCES radiogram_books(id),
  net_name TEXT NOT NULL DEFAULT '',
  msg_number TEXT NOT NULL,
  precedence TEXT NOT NULL DEFAULT 'R',
  hx TEXT NOT NULL DEFAULT '',
  station_of_origin TEXT NOT NULL,
  check_text TEXT NOT NULL DEFAULT '0',
  place_of_origin TEXT NOT NULL DEFAULT '',
  time_filed TEXT NOT NULL DEFAULT '',
  date_filed TEXT NOT NULL DEFAULT '',
  to_name TEXT NOT NULL DEFAULT '',
  to_callsign TEXT NOT NULL DEFAULT '',
  to_address TEXT NOT NULL DEFAULT '',
  to_city_state_zip TEXT NOT NULL DEFAULT '',
  to_phone TEXT NOT NULL DEFAULT '',
  to_email TEXT NOT NULL DEFAULT '',
  message_text TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'INBOUND',
  status TEXT NOT NULL DEFAULT 'LISTED',
  received_from TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL DEFAULT '',
  received_mode TEXT NOT NULL DEFAULT '',
  sent_to TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL DEFAULT '',
  sent_mode TEXT NOT NULL DEFAULT '',
  delivered_at TEXT NOT NULL DEFAULT '',
  delivery_method TEXT NOT NULL DEFAULT '',
  delivery_notes TEXT NOT NULL DEFAULT '',
  svc_required INTEGER NOT NULL DEFAULT 0,
  svc_sent_at TEXT NOT NULL DEFAULT '',
  hxb_expires_at TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS handling_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  radiogram_id INTEGER NOT NULL REFERENCES radiograms(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  counterparty TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT '',
  timestamp_utc TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_rg_status ON radiograms(status);
CREATE INDEX IF NOT EXISTS idx_rg_book ON radiograms(book_id);
CREATE INDEX IF NOT EXISTS idx_rg_created ON radiograms(created_at);
CREATE INDEX IF NOT EXISTS idx_log_rg ON handling_log(radiogram_id);
`;

/**
 * Cleans body.
 * @param raw — raw input parameter.
 * @param maxLen — max len input parameter.
 */
function cleanBody(raw: string | undefined, maxLen = 4000): string {
  return (raw || "").trim().toUpperCase().slice(0, maxLen);
}

const OPERATOR_CACHE_TTL_MS = 30 * 24 * 3600 * 1000;

/**
 * Encapsulates traffic database state, persistence, and domain operations.
 */
export class TrafficDatabase {
  private db!: Database;
  readonly dbPath: string;
  readonly baseDir: string;
  private readonly defaultRadiogramsDir: string;
  private readonly defaultOutboxDir: string;
  private batchDepth = 0;

  private constructor(dbPath: string, defaultRadiogramsDir: string, defaultOutboxDir?: string) {
    this.dbPath = dbPath;
    this.baseDir = path.dirname(path.resolve(dbPath));
    this.defaultRadiogramsDir = defaultRadiogramsDir;
    this.defaultOutboxDir = defaultOutboxDir || path.join(this.baseDir, "outbox");
  }

  static async open(
    dbPath: string,
    defaultRadiogramsDir: string,
    defaultOutboxDir?: string
  ): Promise<TrafficDatabase> {
    const instance = new TrafficDatabase(dbPath, defaultRadiogramsDir, defaultOutboxDir);
    const SQL = await initSqlJs();
    if (fs.existsSync(dbPath)) {
      try {
        const bytes = fs.readFileSync(dbPath);
        if (bytes.length < 16 || bytes.subarray(0, 15).toString("latin1") !== "SQLite format 3") {
          throw new Error("Invalid SQLite file header");
        }
        instance.db = new SQL.Database(bytes);
        const chk = instance.queryOne<{ integrity_check?: string }>("PRAGMA integrity_check;");
        if (chk && chk.integrity_check && String(chk.integrity_check).toLowerCase() !== "ok") {
          throw new Error(`SQLite integrity_check failed: ${chk.integrity_check}`);
        }
      } catch {
        const corruptPath = `${dbPath}.corrupt.${Date.now()}.bak`;
        try {
          fs.renameSync(dbPath, corruptPath);
        } catch {
          // ignore
        }
        instance.db = new SQL.Database();
      }
    } else {
      instance.db = new SQL.Database();
    }
    instance.db.run("PRAGMA foreign_keys = ON;");
    instance.db.run(SCHEMA_SQL);
    instance.ensureDefaultSettings();
    instance.persist();
    return instance;
  }

  /**
   * Closes.
   */
  close(): void {
    this.batchDepth = 0;
    this.persist();
    this.db.close();
  }

  /**
   * Handles persist.
   */
  private persist(): void {
    if (this.batchDepth > 0) return;
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.dbPath}.tmp`;
    const data = this.db.export();
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(this.dbPath, 0o600);
      } catch {
        // ignore on non-POSIX mounts
      }
    }
  }

  /**
   * Coalesces disk persistence across a multi-row batch operation into a single atomic flush at the end.
   * @param fn — synchronous batch callback.
   */
  private runInPersistBatch<T>(fn: () => T): T {
    this.batchDepth += 1;
    try {
      return fn();
    } finally {
      this.batchDepth = Math.max(0, this.batchDepth - 1);
      if (this.batchDepth === 0) {
        this.persist();
      }
    }
  }

  private queryAll<T extends Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return rows;
  }

  private queryOne<T extends Record<string, unknown>>(sql: string, params: SqlValue[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows.length ? rows[0] : null;
  }

  /**
   * Handles last insert row ID.
   */
  private lastInsertRowId(): number {
    const row = this.queryOne<{ id: number }>("SELECT last_insert_rowid() AS id");
    return Number(row?.id || 0);
  }

  /**
   * Ensures default settings.
   */
  private ensureDefaultSettings(): void {
    const sharedConfigPath = path.join(path.dirname(this.defaultRadiogramsDir), "config.txt");
    const shared = readSharedSuitePreferences(sharedConfigPath);
    const defaults: Record<string, string> = {
      operator_call: (process.env.OPERATOR_CALL || shared.operator_call || "W5CDN").trim().toUpperCase() || "W5CDN",
      operator_name: (process.env.OPERATOR_NAME || shared.operator_name || "").trim(),
      operator_qth: (process.env.OPERATOR_QTH || shared.operator_qth || "TYLER, TX").trim().toUpperCase(),
      home_grid: (process.env.HOME_GRID || shared.home_grid || "EM22").trim(),
      home_county: (process.env.HOME_COUNTY || shared.home_county || "Smith").trim(),
      home_state: (process.env.HOME_STATE || shared.home_state || "TX").trim().toUpperCase(),
      lookup_cache_ttl_days: String(shared.lookup_cache_ttl_days || 30),
      radiograms_dir: this.defaultRadiogramsDir,
      theme: "shack-dark",
      ui_font: "system",
      mono_font: "cascadia",
      font_size: "14",
      callsign_size: "15",
      panel_layout: JSON.stringify(DEFAULT_NTS_PANEL_LAYOUT),
      default_precedence: shared.nts_default_precedence || "R",
      default_hx: shared.nts_default_hx || "",
      default_print_layout: shared.nts_default_print_layout || "1up",
      auto_sync_interval_sec: String(shared.nts_auto_sync_interval_sec ?? 30),
      next_msg_number: String(shared.nts_start_msg_number || 1),
      qrz_user: (process.env.QRZ_USER || shared.qrz_user || "").trim(),
      qrz_pass: (process.env.QRZ_PASS || "").trim(),
      dig_packet_enabled: "0",
      dig_winlink_enabled: "0",
      dig_method: "bpq_telnet",
      dig_default_to: "",
      dig_bpq_host: "",
      dig_bpq_port: "8010",
      dig_bpq_bbs_cmd: "BBS",
      dig_bpq_user: "",
      dig_bpq_pass: (process.env.BPQ_PASS || "").trim(),
      dig_bpq_nts_type: "SP",
      dig_bpq_wl_prefix: "RMS:",
      dig_bpq_webmail_url: "",
      dig_pat_url: "",
      dig_outbox_dir: this.defaultOutboxDir,
    };
    for (const [k, v] of Object.entries(defaults)) {
      this.db.run("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", [k, v]);
    }
  }

  /**
   * Gets raw settings map.
   */
  private getRawSettingsMap(): Record<string, string> {
    const rows = this.queryAll<{ key: string; value: string }>("SELECT key, value FROM settings");
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  private getSharedDigitalConfigPath(): string {
    return path.join(path.dirname(this.defaultRadiogramsDir), "digital-routing.json");
  }

  private readSharedDigitalRouting(): SharedDigitalRoutingPayload | null {
    const filePath = this.getSharedDigitalConfigPath();
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as Record<string, unknown>;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const rawMethod = String(raw.method || "bpq_telnet").trim().toLowerCase();
      const method: DigitalMethod =
        rawMethod === "pat" || rawMethod === "outbox" ? rawMethod : "bpq_telnet";
      const parsedPort = Number.parseInt(String(raw.bpq_port ?? 8010), 10);
      return {
        packet_enabled: Boolean(raw.packet_enabled),
        winlink_enabled: Boolean(raw.winlink_enabled),
        method,
        default_to: cleanSingleLine(String(raw.default_to ?? ""), 120),
        bpq_host: cleanSingleLine(String(raw.bpq_host ?? ""), 120),
        bpq_port: Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 8010,
        bpq_bbs_cmd: cleanUpper(String(raw.bpq_bbs_cmd ?? "BBS"), 32),
        bpq_user: cleanSingleLine(String(raw.bpq_user ?? ""), 40),
        bpq_pass: String(raw.bpq_pass ?? "").replace(/[\x00\r\n]/g, ""),
        bpq_nts_type: String(raw.bpq_nts_type ?? "SP").toUpperCase() === "ST" ? "ST" : "SP",
        bpq_wl_prefix: cleanUpper(String(raw.bpq_wl_prefix ?? "RMS:"), 16),
        bpq_webmail_url: cleanSingleLine(String(raw.bpq_webmail_url ?? ""), 240),
        pat_url: cleanSingleLine(String(raw.pat_url ?? ""), 240),
        outbox_dir: cleanSingleLine(String(raw.outbox_dir ?? ""), 400),
        updated_at: String(raw.updated_at ?? "").trim(),
      };
    } catch {
      return null;
    }
  }

  private writeSharedDigitalRouting(payload: SharedDigitalRoutingPayload): void {
    const filePath = this.getSharedDigitalConfigPath();
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf-8");
      try {
        if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
      } catch {
        // ignore chmod errors on non-POSIX mounts
      }
      fs.renameSync(tmp, filePath);
    } catch {
      // non-fatal if shared dir is read-only
    }
  }

  private shouldUseSharedDigital(
    shared: SharedDigitalRoutingPayload | null,
    localUpdatedAt: string
  ): boolean {
    if (!shared) return false;
    if (!localUpdatedAt) return true;
    return Boolean(shared.updated_at && shared.updated_at > localUpdatedAt);
  }

  private normalizeQrzStatus(raw: unknown): QrzVerificationStatus {
    const s = String(raw || "").trim().toLowerCase();
    if (s === "verified") return "verified";
    if (s === "invalid" || s === "failed") return "invalid";
    return "unverified";
  }

  private getSharedQrzConfigPath(): string {
    return path.join(path.dirname(this.defaultRadiogramsDir), "qrz-credentials.json");
  }

  private readSharedQrzCredentials(): SharedQrzCredentialsPayload | null {
    const filePath = this.getSharedQrzConfigPath();
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as Record<string, unknown>;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      return {
        qrz_user: cleanSingleLine(String(raw.qrz_user ?? ""), 120),
        qrz_pass: typeof raw.qrz_pass === "string" ? raw.qrz_pass.replace(/[\x00\r\n]/g, "").slice(0, 200) : "",
        qrz_status: this.normalizeQrzStatus(raw.qrz_status),
        updated_at: String(raw.updated_at ?? "").trim(),
      };
    } catch {
      return null;
    }
  }

  private writeSharedQrzCredentials(payload: SharedQrzCredentialsPayload): void {
    const filePath = this.getSharedQrzConfigPath();
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf-8");
      try {
        if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
      } catch {
        // ignore chmod errors on non-POSIX mounts
      }
      fs.renameSync(tmp, filePath);
    } catch {
      // non-fatal if shared dir is read-only
    }
  }

  private shouldUseSharedQrz(
    shared: SharedQrzCredentialsPayload | null,
    localUpdatedAt: string
  ): boolean {
    if (!shared || !shared.updated_at) return false;
    if (!localUpdatedAt) return true;
    return shared.updated_at > localUpdatedAt;
  }

  /**
   * Gets secret.
   * @param key — key input parameter.
   */
  getSecret(key: "qrz_pass" | "dig_bpq_pass"): string {
    if (key === "dig_bpq_pass") {
      const map = this.getRawSettingsMap();
      const shared = this.readSharedDigitalRouting();
      if (this.shouldUseSharedDigital(shared, map.digital_routing_updated_at || "")) {
        return shared?.bpq_pass || "";
      }
      return map.dig_bpq_pass || "";
    }
    if (key === "qrz_pass") {
      const map = this.getRawSettingsMap();
      const shared = this.readSharedQrzCredentials();
      if (this.shouldUseSharedQrz(shared, map.qrz_updated_at || "")) {
        return shared?.qrz_pass || "";
      }
      return map.qrz_pass || "";
    }
    const row = this.queryOne<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
    return row?.value || "";
  }

  /**
   * Gets settings.
   */
  getSettings(): AppSettings {
    const map = this.getRawSettingsMap();
    const nextNum = Number.parseInt(map.next_msg_number || "1", 10);
    const ttlDays = Number.parseInt(map.lookup_cache_ttl_days || "30", 10);
    const syncSec = Number.parseInt(map.auto_sync_interval_sec || "30", 10);
    const bpqPort = Number.parseInt(map.dig_bpq_port || "8010", 10);
    const sharedQrz = this.readSharedQrzCredentials();
    const useSharedQrz = this.shouldUseSharedQrz(sharedQrz, map.qrz_updated_at || "");
    const qrzUser = useSharedQrz && sharedQrz ? sharedQrz.qrz_user : map.qrz_user || "";
    const qrzPass = useSharedQrz && sharedQrz ? sharedQrz.qrz_pass : map.qrz_pass || "";
    const qrzPassSet = Boolean(qrzPass);
    const qrzConfigured = Boolean(qrzUser && qrzPassSet);
    const rawQrzStatus: QrzVerificationStatus =
      useSharedQrz && sharedQrz
        ? sharedQrz.qrz_status
        : map.qrz_status
          ? this.normalizeQrzStatus(map.qrz_status)
          : map.qrz_verified === "1"
            ? "verified"
            : "unverified";
    const qrzStatus: QrzVerificationStatus =
      rawQrzStatus === "verified" && !qrzConfigured ? "unverified" : rawQrzStatus;
    const sharedDigital = this.readSharedDigitalRouting();
    const useSharedDigital = this.shouldUseSharedDigital(sharedDigital, map.digital_routing_updated_at || "");
    return {
      app_version: APP_VERSION,
      install_mode: detectInstallMode(),
      data_dir: this.baseDir,
      operator_call: map.operator_call || "W5CDN",
      operator_name: map.operator_name || "",
      operator_qth: map.operator_qth || "",
      home_grid: map.home_grid || "EM22",
      home_county: map.home_county || "Smith",
      home_state: map.home_state || "TX",
      lookup_cache_ttl_days: Number.isFinite(ttlDays) && ttlDays >= 1 && ttlDays <= 365 ? ttlDays : 30,
      radiograms_dir: map.radiograms_dir || this.defaultRadiogramsDir,
      theme: resolveCockpitTheme(map.theme, "shack-dark"),
      ui_font: resolveUiFont(map.ui_font, "system"),
      mono_font: resolveMonoFont(map.mono_font, "cascadia"),
      font_size: clampUiFontSize(map.font_size, 14),
      callsign_size: clampCallsignFontSize(map.callsign_size, 15),
      panel_layout: sanitizeSuitePanelLayout(map.panel_layout, DEFAULT_NTS_PANEL_LAYOUT),
      default_precedence: (map.default_precedence as AppSettings["default_precedence"]) || "R",
      default_hx: map.default_hx || "",
      default_print_layout: (map.default_print_layout === "2up" ? "2up" : "1up") as NtsPrintLayout,
      auto_sync_interval_sec: Number.isFinite(syncSec) && syncSec >= 0 && syncSec <= 3600 ? syncSec : 30,
      next_msg_number: Number.isFinite(nextNum) && nextNum > 0 ? nextNum : 1,
      qrz_user: qrzUser,
      qrz_pass_set: qrzPassSet,
      qrz_configured: qrzConfigured,
      qrz_status: qrzStatus,
      qrz_verified: Boolean(qrzConfigured && qrzStatus === "verified"),
      preference_groups: SUITE_PREFERENCE_GROUPS,
      digital: useSharedDigital && sharedDigital
        ? {
            packet_enabled: sharedDigital.packet_enabled,
            winlink_enabled: sharedDigital.winlink_enabled,
            method: sharedDigital.method,
            default_to: sharedDigital.default_to,
            bpq_host: sharedDigital.bpq_host,
            bpq_port: sharedDigital.bpq_port,
            bpq_bbs_cmd: sharedDigital.bpq_bbs_cmd,
            bpq_user: sharedDigital.bpq_user,
            bpq_pass_set: Boolean(sharedDigital.bpq_pass),
            bpq_nts_type: sharedDigital.bpq_nts_type,
            bpq_wl_prefix: sharedDigital.bpq_wl_prefix,
            bpq_webmail_url: sharedDigital.bpq_webmail_url,
            pat_url: sharedDigital.pat_url,
            outbox_dir: sharedDigital.outbox_dir || this.defaultOutboxDir,
          }
        : {
            packet_enabled: map.dig_packet_enabled === "1",
            winlink_enabled: map.dig_winlink_enabled === "1",
            method: (map.dig_method as DigitalMethod) || "bpq_telnet",
            default_to: map.dig_default_to || "",
            bpq_host: map.dig_bpq_host || "",
            bpq_port: Number.isFinite(bpqPort) && bpqPort > 0 && bpqPort <= 65535 ? bpqPort : 8010,
            bpq_bbs_cmd: map.dig_bpq_bbs_cmd ?? "BBS",
            bpq_user: map.dig_bpq_user || "",
            bpq_pass_set: Boolean(map.dig_bpq_pass),
            bpq_nts_type: (map.dig_bpq_nts_type as BpqNtsType) === "ST" ? "ST" : "SP",
            bpq_wl_prefix: map.dig_bpq_wl_prefix ?? "RMS:",
            bpq_webmail_url: map.dig_bpq_webmail_url || "",
            pat_url: map.dig_pat_url || "",
            outbox_dir: map.dig_outbox_dir || this.defaultOutboxDir,
          },
    };
  }

  /**
   * Sets setting.
   * @param key — key input parameter.
   * @param value — value input parameter.
   */
  private setSetting(key: string, value: string): void {
    this.db.run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, value]
    );
  }

  /**
   * Persists whether the saved QRZ XML credentials have been verified (or failed/invalid) and syncs across W5CDN apps.
   * @param verified — verified status flag.
   */
  setQrzVerified(verified: boolean): void {
    const now = utcNowIso();
    const cur = this.getSettings();
    const curPass = this.getSecret("qrz_pass");
    const nextStatus: QrzVerificationStatus = verified ? "verified" : "invalid";
    this.setSetting("qrz_user", cur.qrz_user);
    this.setSetting("qrz_pass", curPass);
    this.setSetting("qrz_status", nextStatus);
    this.setSetting("qrz_verified", verified ? "1" : "0");
    this.setSetting("qrz_updated_at", now);
    this.persist();
    this.writeSharedQrzCredentials({
      qrz_user: cur.qrz_user,
      qrz_pass: curPass,
      qrz_status: nextStatus,
      updated_at: now,
    });
  }

  /**
   * Updates settings.
   * @param patch — patch input parameter.
   */
  updateSettings(patch: SettingsUpdatePatch): AppSettings {
    const prevEffSettings = this.getSettings();
    const prevQrzUser = (prevEffSettings.qrz_user || "").trim();
    const prevQrzPass = this.getSecret("qrz_pass");
    let nextQrzUser = prevQrzUser;
    let nextQrzPass = prevQrzPass;
    let qrzTouched = false;
    let qrzCredsChanged = false;
    if (patch.operator_call !== undefined) {
      this.setSetting("operator_call", cleanUpper(patch.operator_call, 24) || "W5CDN");
    }
    if (patch.operator_name !== undefined) {
      this.setSetting("operator_name", cleanSingleLine(patch.operator_name, 80));
    }
    if (patch.operator_qth !== undefined) {
      this.setSetting("operator_qth", cleanUpper(patch.operator_qth, 120));
    }
    if (patch.home_grid !== undefined) {
      this.setSetting("home_grid", cleanUpper(patch.home_grid, 8));
    }
    if (patch.home_county !== undefined) {
      this.setSetting("home_county", cleanSingleLine(patch.home_county, 120));
    }
    if (patch.home_state !== undefined) {
      this.setSetting("home_state", cleanUpper(patch.home_state, 2));
    }
    if (patch.lookup_cache_ttl_days !== undefined && Number.isFinite(patch.lookup_cache_ttl_days)) {
      this.setSetting("lookup_cache_ttl_days", String(Math.max(1, Math.min(365, Math.floor(patch.lookup_cache_ttl_days)))));
    }
    if (patch.radiograms_dir !== undefined) {
      this.setSetting("radiograms_dir", patch.radiograms_dir.trim() || this.defaultRadiogramsDir);
    }
    if (patch.theme !== undefined) this.setSetting("theme", resolveCockpitTheme(patch.theme));
    if (patch.ui_font !== undefined) this.setSetting("ui_font", resolveUiFont(patch.ui_font));
    if (patch.mono_font !== undefined) this.setSetting("mono_font", resolveMonoFont(patch.mono_font));
    if (patch.font_size !== undefined && Number.isFinite(patch.font_size)) {
      this.setSetting("font_size", String(clampUiFontSize(patch.font_size)));
    }
    if (patch.callsign_size !== undefined && Number.isFinite(patch.callsign_size)) {
      this.setSetting("callsign_size", String(clampCallsignFontSize(patch.callsign_size)));
    }
    if (patch.panel_layout !== undefined) {
      const sanitized = sanitizeSuitePanelLayout(patch.panel_layout, DEFAULT_NTS_PANEL_LAYOUT);
      this.setSetting("panel_layout", JSON.stringify(sanitized));
    }
    if (patch.default_precedence !== undefined) this.setSetting("default_precedence", patch.default_precedence);
    if (patch.default_hx !== undefined) this.setSetting("default_hx", normalizeArrlHx(patch.default_hx));
    if (patch.default_print_layout !== undefined) {
      this.setSetting("default_print_layout", patch.default_print_layout === "2up" ? "2up" : "1up");
    }
    if (patch.auto_sync_interval_sec !== undefined && Number.isFinite(patch.auto_sync_interval_sec)) {
      this.setSetting("auto_sync_interval_sec", String(Math.max(0, Math.min(3600, Math.floor(patch.auto_sync_interval_sec)))));
    }
    if (patch.next_msg_number !== undefined && Number.isFinite(patch.next_msg_number) && patch.next_msg_number > 0) {
      this.setSetting("next_msg_number", String(Math.floor(patch.next_msg_number)));
    }
    if (patch.qrz_user !== undefined) {
      nextQrzUser = cleanUpper(patch.qrz_user, 32);
      if (nextQrzUser !== prevQrzUser) qrzCredsChanged = true;
      this.setSetting("qrz_user", nextQrzUser);
      qrzTouched = true;
    }
    if (patch.clear_qrz_pass) {
      if (prevQrzPass) qrzCredsChanged = true;
      nextQrzPass = "";
      this.setSetting("qrz_pass", "");
      qrzTouched = true;
    } else if (patch.qrz_pass) {
      if (patch.qrz_pass !== prevQrzPass) qrzCredsChanged = true;
      nextQrzPass = patch.qrz_pass;
      this.setSetting("qrz_pass", patch.qrz_pass);
      qrzTouched = true;
    }
    if (qrzCredsChanged) {
      const now = utcNowIso();
      this.setSetting("qrz_user", nextQrzUser);
      this.setSetting("qrz_pass", nextQrzPass);
      this.setSetting("qrz_status", "unverified");
      this.setSetting("qrz_verified", "0");
      this.setSetting("qrz_updated_at", now);
      this.writeSharedQrzCredentials({
        qrz_user: nextQrzUser,
        qrz_pass: nextQrzPass,
        qrz_status: "unverified",
        updated_at: now,
      });
    } else if (qrzTouched && !fs.existsSync(this.getSharedQrzConfigPath()) && (nextQrzUser || nextQrzPass)) {
      const now = utcNowIso();
      this.setSetting("qrz_updated_at", now);
      this.writeSharedQrzCredentials({
        qrz_user: nextQrzUser,
        qrz_pass: nextQrzPass,
        qrz_status: prevEffSettings.qrz_status,
        updated_at: now,
      });
    }

    if (patch.digital) {
      const prevEff = this.getSettings().digital;
      const prevPass = this.getSecret("dig_bpq_pass");
      const prevSnapshot: SharedDigitalRoutingPayload = {
        packet_enabled: prevEff.packet_enabled,
        winlink_enabled: prevEff.winlink_enabled,
        method: prevEff.method,
        default_to: prevEff.default_to,
        bpq_host: prevEff.bpq_host,
        bpq_port: prevEff.bpq_port,
        bpq_bbs_cmd: prevEff.bpq_bbs_cmd,
        bpq_user: prevEff.bpq_user,
        bpq_pass: prevPass,
        bpq_nts_type: prevEff.bpq_nts_type,
        bpq_wl_prefix: prevEff.bpq_wl_prefix,
        bpq_webmail_url: prevEff.bpq_webmail_url,
        pat_url: prevEff.pat_url,
        outbox_dir: prevEff.outbox_dir,
        updated_at: "",
      };

      const d = patch.digital;
      const nextPacket = d.packet_enabled !== undefined ? Boolean(d.packet_enabled) : prevEff.packet_enabled;
      const nextWinlink = d.winlink_enabled !== undefined ? Boolean(d.winlink_enabled) : prevEff.winlink_enabled;
      const nextMethod: DigitalMethod = d.method !== undefined ? d.method : prevEff.method;
      const nextDefaultTo = d.default_to !== undefined ? d.default_to.trim() : prevEff.default_to;
      const nextBpqHost = d.bpq_host !== undefined ? d.bpq_host.trim() : prevEff.bpq_host;
      const nextBpqPort =
        d.bpq_port !== undefined && Number.isFinite(d.bpq_port)
          ? Math.min(65535, Math.max(1, Math.round(d.bpq_port)))
          : prevEff.bpq_port;
      const nextBpqCmd = d.bpq_bbs_cmd !== undefined ? cleanUpper(d.bpq_bbs_cmd, 32) : prevEff.bpq_bbs_cmd;
      const nextBpqUser = d.bpq_user !== undefined ? d.bpq_user.trim() : prevEff.bpq_user;
      const nextBpqPass = d.clear_bpq_pass ? "" : d.bpq_pass ? d.bpq_pass : prevPass;
      const nextBpqNtsType: BpqNtsType =
        d.bpq_nts_type !== undefined ? (d.bpq_nts_type === "ST" ? "ST" : "SP") : prevEff.bpq_nts_type;
      const nextBpqWlPrefix =
        d.bpq_wl_prefix !== undefined ? cleanUpper(d.bpq_wl_prefix, 16) : prevEff.bpq_wl_prefix;
      const nextBpqWebmail =
        d.bpq_webmail_url !== undefined ? d.bpq_webmail_url.trim() : prevEff.bpq_webmail_url;
      const nextPatUrl = d.pat_url !== undefined ? d.pat_url.trim() : prevEff.pat_url;
      const nextOutboxDir = d.outbox_dir !== undefined ? d.outbox_dir.trim() : prevEff.outbox_dir;

      this.setSetting("dig_packet_enabled", nextPacket ? "1" : "0");
      this.setSetting("dig_winlink_enabled", nextWinlink ? "1" : "0");
      this.setSetting("dig_method", nextMethod);
      this.setSetting("dig_default_to", nextDefaultTo);
      this.setSetting("dig_bpq_host", nextBpqHost);
      this.setSetting("dig_bpq_port", String(nextBpqPort));
      this.setSetting("dig_bpq_bbs_cmd", nextBpqCmd);
      this.setSetting("dig_bpq_user", nextBpqUser);
      this.setSetting("dig_bpq_pass", nextBpqPass);
      this.setSetting("dig_bpq_nts_type", nextBpqNtsType);
      this.setSetting("dig_bpq_wl_prefix", nextBpqWlPrefix);
      this.setSetting("dig_bpq_webmail_url", nextBpqWebmail);
      this.setSetting("dig_pat_url", nextPatUrl);
      this.setSetting("dig_outbox_dir", nextOutboxDir);

      const nextSnapshot: SharedDigitalRoutingPayload = {
        packet_enabled: nextPacket,
        winlink_enabled: nextWinlink,
        method: nextMethod,
        default_to: nextDefaultTo,
        bpq_host: nextBpqHost,
        bpq_port: nextBpqPort,
        bpq_bbs_cmd: nextBpqCmd,
        bpq_user: nextBpqUser,
        bpq_pass: nextBpqPass,
        bpq_nts_type: nextBpqNtsType,
        bpq_wl_prefix: nextBpqWlPrefix,
        bpq_webmail_url: nextBpqWebmail,
        pat_url: nextPatUrl,
        outbox_dir: nextOutboxDir,
        updated_at: "",
      };
      const changed = JSON.stringify(prevSnapshot) !== JSON.stringify(nextSnapshot);
      if (changed || !fs.existsSync(this.getSharedDigitalConfigPath())) {
        const now = utcNowIso();
        this.setSetting("digital_routing_updated_at", now);
        this.writeSharedDigitalRouting({ ...nextSnapshot, updated_at: now });
      }
    }
    this.persist();
    const updated = this.getSettings();
    const sharedConfigPath = path.join(path.dirname(this.defaultRadiogramsDir), "config.txt");
    writeSharedSuitePreferences(sharedConfigPath, {
      operator_call: updated.operator_call,
      operator_name: updated.operator_name,
      operator_qth: updated.operator_qth,
      home_grid: updated.home_grid,
      home_county: updated.home_county,
      home_state: updated.home_state,
      lookup_cache_ttl_days: updated.lookup_cache_ttl_days,
      qrz_user: updated.qrz_user,
      nts_start_msg_number: updated.next_msg_number,
      nts_default_precedence: updated.default_precedence,
      nts_default_hx: updated.default_hx,
      nts_default_print_layout: updated.default_print_layout,
      nts_auto_sync_interval_sec: updated.auto_sync_interval_sec,
    });
    return updated;
  }

  // ─── Local Operator Lookup Cache (30-Day Offline Resilience) ──────────────
  getCachedOperator(callsign: string): OperatorCacheEntry | null {
    const clean = cleanUpper(callsign, 24);
    if (!clean) return null;
    const row = this.queryOne<Record<string, unknown>>("SELECT * FROM operators WHERE callsign = ?", [clean]);
    if (!row) return null;
    return {
      callsign: String(row.callsign || ""),
      name: String(row.name || ""),
      address: String(row.address || ""),
      city_state_zip: String(row.city_state_zip || ""),
      qth: String(row.qth || ""),
      grid: String(row.grid || ""),
      email: String(row.email || ""),
      source: String(row.source || "cache"),
      cached_at: String(row.cached_at || ""),
    };
  }

  /**
   * Handles cache operator lookup.
   * @param res — res input parameter.
   */
  cacheOperatorLookup(res: CallsignLookupResult): void {
    if (!res.found || !res.callsign) return;
    this.db.run(
      `INSERT INTO operators (callsign, name, address, city_state_zip, qth, grid, email, source, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(callsign) DO UPDATE SET
         name = CASE WHEN excluded.name != '' THEN excluded.name ELSE operators.name END,
         address = CASE WHEN excluded.address != '' THEN excluded.address ELSE operators.address END,
         city_state_zip = CASE WHEN excluded.city_state_zip != '' THEN excluded.city_state_zip ELSE operators.city_state_zip END,
         qth = CASE WHEN excluded.qth != '' THEN excluded.qth ELSE operators.qth END,
         grid = CASE WHEN excluded.grid != '' THEN excluded.grid ELSE operators.grid END,
         email = CASE WHEN excluded.email != '' THEN excluded.email ELSE operators.email END,
         source = excluded.source,
         cached_at = excluded.cached_at`,
      [
        cleanUpper(res.callsign, 24),
        cleanUpper(res.name, 120),
        cleanUpper(res.address, 200),
        cleanUpper(res.city_state_zip, 160),
        cleanUpper(res.qth, 120),
        cleanUpper(res.grid, 16),
        (res.email || "").trim().slice(0, 120),
        res.source,
        utcNowIso(),
      ]
    );
    this.persist();
  }

  /**
   * Handles is operator cache fresh.
   * @param entry — entry input parameter.
   */
  isOperatorCacheFresh(entry: OperatorCacheEntry | null): boolean {
    if (!entry || !entry.cached_at) return false;
    const ttlDays = this.getSettings().lookup_cache_ttl_days || 30;
    const ageMs = Date.now() - Date.parse(entry.cached_at);
    return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < ttlDays * 24 * 3600 * 1000;
  }

  // ─── Backups (.zip with net_logger parity + raw .db support) ──────────────
  exportBackupBytes(): Uint8Array {
    return this.db.export();
  }

  /**
   * Exports backup ZIP bytes asynchronously.
   */
  async exportBackupZipBytes(): Promise<Buffer> {
    const s = this.getSettings();
    return buildSqliteBackupZip({
      appName: APP_NAME,
      appVersion: APP_VERSION,
      dbFileName: "nts_traffic.db",
      dbBytes: this.exportBackupBytes(),
      radiogramsDir: s.radiograms_dir,
    });
  }

  /**
   * Handles replace from bytes asynchronously.
   * @param bytes — bytes input parameter.
   */
  async replaceFromBytes(bytes: Uint8Array): Promise<void> {
    const SQL = await initSqlJs();
    const candidate = new SQL.Database(bytes);
    candidate.run("PRAGMA foreign_keys = ON;");
    candidate.run(SCHEMA_SQL);
    this.db.close();
    this.db = candidate;
    this.ensureDefaultSettings();
    const now = utcNowIso();
    const restoredMap = this.getRawSettingsMap();
    this.setSetting("qrz_updated_at", now);
    this.setSetting("digital_routing_updated_at", now);
    this.persist();
    if (fs.existsSync(this.getSharedQrzConfigPath())) {
      this.writeSharedQrzCredentials({
        qrz_user: restoredMap.qrz_user || "",
        qrz_pass: restoredMap.qrz_pass || "",
        qrz_status: restoredMap.qrz_status
          ? this.normalizeQrzStatus(restoredMap.qrz_status)
          : restoredMap.qrz_verified === "1"
            ? "verified"
            : "unverified",
        updated_at: now,
      });
    }
    if (fs.existsSync(this.getSharedDigitalConfigPath())) {
      const bpqPort = Number.parseInt(restoredMap.dig_bpq_port || "8010", 10);
      this.writeSharedDigitalRouting({
        packet_enabled: restoredMap.dig_packet_enabled === "1",
        winlink_enabled: restoredMap.dig_winlink_enabled === "1",
        method: (restoredMap.dig_method as DigitalMethod) || "bpq_telnet",
        default_to: restoredMap.dig_default_to || "",
        bpq_host: restoredMap.dig_bpq_host || "",
        bpq_port: Number.isFinite(bpqPort) && bpqPort > 0 && bpqPort <= 65535 ? bpqPort : 8010,
        bpq_bbs_cmd: restoredMap.dig_bpq_bbs_cmd ?? "BBS",
        bpq_user: restoredMap.dig_bpq_user || "",
        bpq_pass: restoredMap.dig_bpq_pass || "",
        bpq_nts_type: (restoredMap.dig_bpq_nts_type as BpqNtsType) === "ST" ? "ST" : "SP",
        bpq_wl_prefix: restoredMap.dig_bpq_wl_prefix ?? "RMS:",
        bpq_webmail_url: restoredMap.dig_bpq_webmail_url || "",
        pat_url: restoredMap.dig_pat_url || "",
        outbox_dir: restoredMap.dig_outbox_dir || this.defaultOutboxDir,
        updated_at: now,
      });
    }
  }

  async restoreBackupFromFile(backupFilePath: string): Promise<{ ok: boolean; restored_radiograms: number; message: string }> {
    const bytes = fs.readFileSync(backupFilePath);
    return this.restoreBackupFromBuffer(bytes);
  }

  async restoreBackupFromBuffer(zipOrDbBytes: Buffer | Uint8Array): Promise<{ ok: boolean; restored_radiograms: number; message: string }> {
    const s = this.getSettings();
    const res = await restoreSqliteBackupZip({
      expectedDbFileName: "nts_traffic.db",
      zipBytes: zipOrDbBytes,
      radiogramsDir: s.radiograms_dir,
      onReplaceDbBytes: (dbBytes) => this.replaceFromBytes(dbBytes),
    });
    this.importSharedRadiogramsFromFolder();
    return res;
  }

  /**
   * Creates pre update backup asynchronously.
   */
  async createPreUpdateBackup(): Promise<string | null> {
    try {
      fs.mkdirSync(this.baseDir, { recursive: true });
      const zipBuf = await this.exportBackupZipBytes();
      const bakPath = path.join(this.baseDir, "nts_traffic.pre_update.bak");
      fs.writeFileSync(bakPath, zipBuf);
      return bakPath;
    } catch {
      return null;
    }
  }

  // ─── Two-Way Shared Radiograms Folder Sync (Imports from W5CDN Net Logger) ─
  importSharedRadiogramsFromFolder(folderPath?: string): { imported: number } {
    const targetDir = path.resolve(folderPath || this.getSettings().radiograms_dir);
    if (!fs.existsSync(targetDir)) return { imported: 0 };

    const existingRows = this.queryAll<{ file_path: string; msg_number: string; station_of_origin: string; date_filed: string }>(
      "SELECT file_path, msg_number, station_of_origin, date_filed FROM radiograms"
    );
    const knownPaths = new Set(existingRows.map((r) => (r.file_path ? path.resolve(r.file_path) : "")));
    const knownKeys = new Set(
      existingRows.map(
        (r) => `${String(r.msg_number || "").toUpperCase()}|${String(r.station_of_origin || "").toUpperCase()}|${String(r.date_filed || "").toUpperCase()}`
      )
    );

    let imported = 0;
    this.runInPersistBatch(() => {
      for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".txt")) continue;
        const fullPath = path.resolve(targetDir, entry.name);
        if (knownPaths.has(fullPath)) continue;

        let text = "";
        try {
          text = fs.readFileSync(fullPath, "utf-8");
        } catch {
          continue;
        }
        const parsed = parseArrlRadiogramFileText(text, fullPath);
        if (!parsed || !parsed.msg_number) continue;

        const dedupKey = `${parsed.msg_number}|${parsed.station_of_origin || ""}|${parsed.date_filed || ""}`;
        if (knownKeys.has(dedupKey)) continue;

        const created = this.createRadiogram(parsed);
        knownPaths.add(path.resolve(created.file_path));
        knownKeys.add(dedupKey);
        imported += 1;
      }
    });
    return { imported };
  }

  /**
   * Handles map radiogram.
   * @param row — row input parameter.
   */
  private mapRadiogram(row: Record<string, unknown>): Radiogram {
    return {
      id: Number(row.id),
      book_id: row.book_id === null || row.book_id === undefined ? null : Number(row.book_id),
      net_name: String(row.net_name || ""),
      msg_number: String(row.msg_number || ""),
      precedence: String(row.precedence || "R") as Radiogram["precedence"],
      hx: String(row.hx || ""),
      station_of_origin: String(row.station_of_origin || ""),
      check_text: String(row.check_text || "0"),
      place_of_origin: String(row.place_of_origin || ""),
      time_filed: String(row.time_filed || ""),
      date_filed: String(row.date_filed || ""),
      to_name: String(row.to_name || ""),
      to_callsign: String(row.to_callsign || ""),
      to_address: String(row.to_address || ""),
      to_city_state_zip: String(row.to_city_state_zip || ""),
      to_phone: String(row.to_phone || ""),
      to_email: String(row.to_email || ""),
      message_text: String(row.message_text || ""),
      signature: String(row.signature || ""),
      direction: String(row.direction || "INBOUND") as Radiogram["direction"],
      status: String(row.status || "LISTED") as Radiogram["status"],
      received_from: String(row.received_from || ""),
      received_at: String(row.received_at || ""),
      received_mode: String(row.received_mode || ""),
      sent_to: String(row.sent_to || ""),
      sent_at: String(row.sent_at || ""),
      sent_mode: String(row.sent_mode || ""),
      delivered_at: String(row.delivered_at || ""),
      delivery_method: String(row.delivery_method || ""),
      delivery_notes: String(row.delivery_notes || ""),
      svc_required: Boolean(row.svc_required),
      svc_sent_at: String(row.svc_sent_at || ""),
      hxb_expires_at: String(row.hxb_expires_at || ""),
      file_path: String(row.file_path || ""),
      created_at: String(row.created_at || ""),
      updated_at: String(row.updated_at || ""),
    };
  }

  /**
   * Gets radiogram.
   * @param id — ID input parameter.
   */
  getRadiogram(id: number): Radiogram | null {
    const row = this.queryOne("SELECT * FROM radiograms WHERE id = ?", [id]);
    return row ? this.mapRadiogram(row) : null;
  }

  /**
   * Handles allocate next number.
   * @param explicit — explicit input parameter.
   */
  private allocateNextNumber(explicit: string | undefined): string {
    const cleaned = cleanUpper(explicit, 20);
    const settings = this.getSettings();
    if (cleaned) {
      if (/^\d+$/.test(cleaned)) {
        const numeric = Number.parseInt(cleaned, 10);
        if (numeric >= settings.next_msg_number) {
          this.db.run(
            "INSERT INTO settings (key, value) VALUES ('next_msg_number', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [String(numeric + 1)]
          );
        }
      }
      return cleaned;
    }
    const assigned = String(settings.next_msg_number);
    this.db.run(
      "INSERT INTO settings (key, value) VALUES ('next_msg_number', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [String(settings.next_msg_number + 1)]
    );
    return assigned;
  }

  /**
   * Handles add handling log.
   * @param radiogramId — radiogram ID input parameter.
   * @param action — action input parameter.
   * @param counterparty — counterparty input parameter.
   * @param mode — mode input parameter.
   * @param notes — notes input parameter.
   */
  addHandlingLog(radiogramId: number, action: string, counterparty = "", mode = "", notes = ""): void {
    this.db.run(
      "INSERT INTO handling_log (radiogram_id, action, counterparty, mode, timestamp_utc, notes) VALUES (?, ?, ?, ?, ?, ?)",
      [radiogramId, cleanUpper(action, 32), cleanUpper(counterparty, 48), cleanUpper(mode, 32), utcNowIso(), notes.trim()]
    );
  }

  /**
   * Gets handling log.
   * @param radiogramId — radiogram ID input parameter.
   */
  getHandlingLog(radiogramId: number): HandlingLogEntry[] {
    return this.queryAll<Record<string, unknown>>(
      "SELECT * FROM handling_log WHERE radiogram_id = ? ORDER BY id DESC",
      [radiogramId]
    ).map((r) => ({
      id: Number(r.id),
      radiogram_id: Number(r.radiogram_id),
      action: String(r.action || ""),
      counterparty: String(r.counterparty || ""),
      mode: String(r.mode || ""),
      timestamp_utc: String(r.timestamp_utc || ""),
      notes: String(r.notes || ""),
    }));
  }

  /**
   * Creates radiogram.
   * @param input — input input parameter.
   */
  createRadiogram(input: RadiogramInput): Radiogram {
    const settings = this.getSettings();
    const nowIso = utcNowIso();
    const msgNumber = this.allocateNextNumber(input.msg_number);
    const hx = normalizeArrlHx(input.hx !== undefined ? input.hx : settings.default_hx || "");
    const hxFlags = parseHxFlags(hx);
    const body = cleanBody(input.message_text);
    const checkText = computeArrlCheck(body).label;
    const hxbExpiresAt = computeHxbExpiryIso(hx, nowIso);
    const origin = cleanUpper(input.station_of_origin, 24) || settings.operator_call;
    const direction = input.direction || (input.received_from ? "INBOUND" : "ORIGINATED");
    const status = input.status || "LISTED";

    this.db.run(
      `INSERT INTO radiograms (
        book_id, net_name, msg_number, precedence, hx, station_of_origin, check_text,
        place_of_origin, time_filed, date_filed, to_name, to_callsign, to_address,
        to_city_state_zip, to_phone, to_email, message_text, signature, direction,
        status, received_from, received_at, received_mode, sent_to, sent_at, sent_mode,
        delivered_at, delivery_method, delivery_notes, svc_required, svc_sent_at,
        hxb_expires_at, file_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
      [
        input.book_id ?? null,
        cleanUpper(input.net_name, 120),
        msgNumber,
        input.precedence || settings.default_precedence,
        hx,
        origin,
        checkText,
        cleanUpper(input.place_of_origin, 120) || (direction === "ORIGINATED" ? settings.operator_qth : ""),
        cleanUpper(input.time_filed, 16) || currentUtcCompact(),
        cleanUpper(input.date_filed, 24) || currentUtcDateShort(),
        cleanUpper(input.to_name, 120),
        cleanUpper(input.to_callsign, 24),
        cleanUpper(input.to_address, 200),
        cleanUpper(input.to_city_state_zip, 160),
        cleanUpper(input.to_phone, 60),
        cleanUpper(input.to_email, 120),
        body,
        cleanUpper(input.signature, 120),
        direction,
        status,
        cleanUpper(input.received_from, 24),
        cleanUpper(input.received_at, 32),
        cleanUpper(input.received_mode, 32),
        cleanUpper(input.sent_to, 24),
        cleanUpper(input.sent_at, 32),
        cleanUpper(input.sent_mode, 32),
        cleanUpper(input.delivered_at, 32),
        cleanUpper(input.delivery_method, 32),
        (input.delivery_notes || "").trim().slice(0, 1000),
        hxFlags.svcRequired ? 1 : 0,
        cleanUpper(input.svc_sent_at, 32),
        hxbExpiresAt,
        nowIso,
        nowIso,
      ]
    );

    const id = this.lastInsertRowId();
    this.addHandlingLog(
      id,
      direction === "ORIGINATED" ? "ORIGINATED" : "RECEIVED",
      cleanUpper(input.received_from, 24) || origin,
      cleanUpper(input.received_mode, 32)
    );

    const created = this.getRadiogram(id)!;
    const syncedPath = syncRadiogramToFolder(created, settings.radiograms_dir);
    this.db.run("UPDATE radiograms SET file_path = ? WHERE id = ?", [syncedPath, id]);
    this.persist();
    return this.getRadiogram(id)!;
  }

  /**
   * Updates radiogram.
   * @param id — ID input parameter.
   * @param patch — patch input parameter.
   */
  updateRadiogram(id: number, patch: RadiogramInput): Radiogram {
    const existing = this.getRadiogram(id);
    if (!existing) throw new Error(`Radiogram #${id} not found`);
    const settings = this.getSettings();
    const nowIso = utcNowIso();

    const hx = patch.hx !== undefined ? normalizeArrlHx(patch.hx) : existing.hx;
    const hxFlags = parseHxFlags(hx);
    const body = patch.message_text !== undefined ? cleanBody(patch.message_text) : existing.message_text;
    const checkText = computeArrlCheck(body).label;
    const hxbExpiresAt = patch.hx !== undefined ? computeHxbExpiryIso(hx, existing.created_at) : existing.hxb_expires_at;
    const nextStatus = patch.status || existing.status;

    this.db.run(
      `UPDATE radiograms SET
        net_name = ?, msg_number = ?, precedence = ?, hx = ?, station_of_origin = ?,
        check_text = ?, place_of_origin = ?, time_filed = ?, date_filed = ?,
        to_name = ?, to_callsign = ?, to_address = ?, to_city_state_zip = ?,
        to_phone = ?, to_email = ?, message_text = ?, signature = ?, direction = ?,
        status = ?, received_from = ?, received_at = ?, received_mode = ?,
        sent_to = ?, sent_at = ?, sent_mode = ?, delivered_at = ?, delivery_method = ?,
        delivery_notes = ?, svc_required = ?, svc_sent_at = ?, hxb_expires_at = ?,
        updated_at = ?
      WHERE id = ?`,
      [
        patch.net_name !== undefined ? cleanUpper(patch.net_name, 120) : existing.net_name,
        patch.msg_number !== undefined ? cleanUpper(patch.msg_number, 20) || existing.msg_number : existing.msg_number,
        patch.precedence || existing.precedence,
        hx,
        patch.station_of_origin !== undefined ? cleanUpper(patch.station_of_origin, 24) || existing.station_of_origin : existing.station_of_origin,
        checkText,
        patch.place_of_origin !== undefined ? cleanUpper(patch.place_of_origin, 120) : existing.place_of_origin,
        patch.time_filed !== undefined ? cleanUpper(patch.time_filed, 16) : existing.time_filed,
        patch.date_filed !== undefined ? cleanUpper(patch.date_filed, 24) : existing.date_filed,
        patch.to_name !== undefined ? cleanUpper(patch.to_name, 120) : existing.to_name,
        patch.to_callsign !== undefined ? cleanUpper(patch.to_callsign, 24) : existing.to_callsign,
        patch.to_address !== undefined ? cleanUpper(patch.to_address, 200) : existing.to_address,
        patch.to_city_state_zip !== undefined ? cleanUpper(patch.to_city_state_zip, 160) : existing.to_city_state_zip,
        patch.to_phone !== undefined ? cleanUpper(patch.to_phone, 60) : existing.to_phone,
        patch.to_email !== undefined ? cleanUpper(patch.to_email, 120) : existing.to_email,
        body,
        patch.signature !== undefined ? cleanUpper(patch.signature, 120) : existing.signature,
        patch.direction || existing.direction,
        nextStatus,
        patch.received_from !== undefined ? cleanUpper(patch.received_from, 24) : existing.received_from,
        patch.received_at !== undefined ? cleanUpper(patch.received_at, 32) : existing.received_at,
        patch.received_mode !== undefined ? cleanUpper(patch.received_mode, 32) : existing.received_mode,
        patch.sent_to !== undefined ? cleanUpper(patch.sent_to, 24) : existing.sent_to,
        patch.sent_at !== undefined ? cleanUpper(patch.sent_at, 32) : existing.sent_at,
        patch.sent_mode !== undefined ? cleanUpper(patch.sent_mode, 32) : existing.sent_mode,
        patch.delivered_at !== undefined ? cleanUpper(patch.delivered_at, 32) : existing.delivered_at,
        patch.delivery_method !== undefined ? cleanUpper(patch.delivery_method, 32) : existing.delivery_method,
        patch.delivery_notes !== undefined ? patch.delivery_notes.trim().slice(0, 1000) : existing.delivery_notes,
        hxFlags.svcRequired ? 1 : 0,
        patch.svc_sent_at !== undefined ? cleanUpper(patch.svc_sent_at, 32) : existing.svc_sent_at,
        hxbExpiresAt,
        nowIso,
        id,
      ]
    );

    if (nextStatus !== existing.status) {
      this.addHandlingLog(
        id,
        nextStatus,
        patch.sent_to || existing.sent_to || existing.to_name,
        patch.sent_mode || patch.delivery_method || ""
      );
    }
    if (patch.svc_sent_at && !existing.svc_sent_at) {
      this.addHandlingLog(id, "SVC_SENT", existing.station_of_origin, "");
    }

    const updated = this.getRadiogram(id)!;
    const syncedPath = syncRadiogramToFolder(updated, settings.radiograms_dir);
    this.db.run("UPDATE radiograms SET file_path = ? WHERE id = ?", [syncedPath, id]);
    this.persist();
    return this.getRadiogram(id)!;
  }

  /**
   * Deletes radiogram.
   * @param id — ID input parameter.
   */
  deleteRadiogram(id: number): boolean {
    const existing = this.getRadiogram(id);
    if (!existing) return false;
    const settings = this.getSettings();
    this.db.run("DELETE FROM radiograms WHERE id = ?", [id]);
    deleteRadiogramFile(existing.file_path, settings.radiograms_dir);
    this.persist();
    return true;
  }

  createBook(input: BookCreateInput): { book: RadiogramBook; members: Radiogram[] } {
    if (!input.addressees || input.addressees.length === 0) {
      throw new Error("A Book Message requires at least one addressee");
    }
    const settings = this.getSettings();
    const nowIso = utcNowIso();
    const hx = normalizeArrlHx(input.hx !== undefined ? input.hx : settings.default_hx || "");
    const origin = cleanUpper(input.station_of_origin, 24) || settings.operator_call;
    const place = cleanUpper(input.place_of_origin, 120) || settings.operator_qth;
    const timeFiled = cleanUpper(input.time_filed, 16) || currentUtcCompact();
    const dateFiled = cleanUpper(input.date_filed, 24) || currentUtcDateShort();
    const body = cleanBody(input.message_text);
    const sig = cleanUpper(input.signature, 120);
    const prec = input.precedence || settings.default_precedence;

    this.db.run(
      `INSERT INTO radiogram_books (
        title, precedence, hx, station_of_origin, place_of_origin,
        time_filed, date_filed, message_text, signature, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [cleanUpper(input.title, 120) || "BOOK MESSAGE", prec, hx, origin, place, timeFiled, dateFiled, body, sig, nowIso]
    );
    const bookId = this.lastInsertRowId();

    let nextExplicit = input.start_number && input.start_number > 0 ? Math.floor(input.start_number) : null;
    const members: Radiogram[] = [];
    this.runInPersistBatch(() => {
      for (const addr of input.addressees) {
        const explicitNum = addr.msg_number || (nextExplicit !== null ? String(nextExplicit++) : undefined);
        const rg = this.createRadiogram({
          book_id: bookId,
          net_name: input.net_name,
          msg_number: explicitNum,
          precedence: prec,
          hx,
          station_of_origin: origin,
          place_of_origin: place,
          time_filed: timeFiled,
          date_filed: dateFiled,
          to_name: addr.to_name,
          to_callsign: addr.to_callsign,
          to_address: addr.to_address,
          to_city_state_zip: addr.to_city_state_zip,
          to_phone: addr.to_phone,
          to_email: addr.to_email,
          message_text: body,
          signature: sig,
          direction: input.direction || (input.received_from ? "INBOUND" : "ORIGINATED"),
          status: "LISTED",
          received_from: input.received_from,
          received_at: input.received_at,
        });
        members.push(rg);
      }
    });

    const book = this.listBooks().find((b) => b.id === bookId)!;
    return { book, members };
  }

  /**
   * Lists books.
   */
  listBooks(): RadiogramBook[] {
    const rows = this.queryAll<Record<string, unknown>>(
      `SELECT b.*,
        COUNT(r.id) AS member_count,
        SUM(CASE WHEN r.status = 'DELIVERED' THEN 1 ELSE 0 END) AS delivered_count,
        SUM(CASE WHEN r.status = 'RELAYED' THEN 1 ELSE 0 END) AS relayed_count
       FROM radiogram_books b
       LEFT JOIN radiograms r ON r.book_id = b.id
       GROUP BY b.id
       ORDER BY b.id DESC`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      title: String(r.title || ""),
      precedence: String(r.precedence || "R") as RadiogramBook["precedence"],
      hx: String(r.hx || ""),
      station_of_origin: String(r.station_of_origin || ""),
      place_of_origin: String(r.place_of_origin || ""),
      time_filed: String(r.time_filed || ""),
      date_filed: String(r.date_filed || ""),
      message_text: String(r.message_text || ""),
      signature: String(r.signature || ""),
      created_at: String(r.created_at || ""),
      member_count: Number(r.member_count || 0),
      delivered_count: Number(r.delivered_count || 0),
      relayed_count: Number(r.relayed_count || 0),
    }));
  }

  /**
   * Gets book members.
   * @param bookId — book ID input parameter.
   */
  getBookMembers(bookId: number): Radiogram[] {
    return this.queryAll("SELECT * FROM radiograms WHERE book_id = ? ORDER BY id ASC", [bookId]).map((r) =>
      this.mapRadiogram(r)
    );
  }

  /**
   * Handles matches queue.
   * @param rg — rg input parameter.
   * @param queue — queue input parameter.
   */
  private matchesQueue(rg: Radiogram, queue: QueueView): boolean {
    if (queue === "all") return true;
    if (queue === "needs_action") {
      return rg.status === "LISTED" || rg.status === "ASSIGNED";
    }
    if (queue === "ready_relay") {
      return (rg.status === "LISTED" || rg.status === "ASSIGNED") && rg.direction !== "INBOUND"
        ? true
        : (rg.status === "LISTED" || rg.status === "ASSIGNED") && Boolean(rg.sent_to || rg.to_city_state_zip);
    }
    if (queue === "followup") {
      const needsSvc = rg.svc_required && !rg.svc_sent_at && rg.status !== "CANCELLED";
      const hasHxb = Boolean(rg.hxb_expires_at) && (rg.status === "LISTED" || rg.status === "ASSIGNED");
      return needsSvc || hasHxb;
    }
    if (queue === "archive") {
      return rg.status === "DELIVERED" || rg.status === "RELAYED" || rg.status === "CANCELLED";
    }
    return true;
  }

  /**
   * Lists radiograms.
   * @param queue — queue input parameter.
   * @param search — search input parameter.
   * @param bookId — book ID input parameter.
   */
  listRadiograms(queue: QueueView = "all", search = "", bookId: number | null = null): Radiogram[] {
    const all = this.queryAll("SELECT * FROM radiograms ORDER BY id DESC").map((r) => this.mapRadiogram(r));
    const q = search.trim().toLowerCase();
    return all.filter((rg) => {
      if (bookId !== null && rg.book_id !== bookId) return false;
      if (!this.matchesQueue(rg, queue)) return false;
      if (!q) return true;
      const hay = [
        rg.msg_number,
        rg.station_of_origin,
        rg.place_of_origin,
        rg.to_name,
        rg.to_callsign,
        rg.to_city_state_zip,
        rg.message_text,
        rg.received_from,
        rg.sent_to,
        rg.net_name,
        rg.hx,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  /**
   * Gets queue counts.
   */
  getQueueCounts(): QueueCounts {
    const all = this.queryAll("SELECT * FROM radiograms").map((r) => this.mapRadiogram(r));
    return {
      needs_action: all.filter((rg) => this.matchesQueue(rg, "needs_action")).length,
      ready_relay: all.filter((rg) => this.matchesQueue(rg, "ready_relay")).length,
      followup: all.filter((rg) => this.matchesQueue(rg, "followup")).length,
      archive: all.filter((rg) => this.matchesQueue(rg, "archive")).length,
      all: all.length,
    };
  }

  /**
   * Gets monthly SAR stats.
   * @param month — month input parameter.
   */
  getMonthlySarStats(month: string): MonthlySarStats {
    const rows = this.queryAll("SELECT * FROM radiograms WHERE created_at LIKE ?", [`${month}%`]).map((r) =>
      this.mapRadiogram(r)
    );
    let originated = 0;
    let received = 0;
    let sent = 0;
    let delivered = 0;
    for (const rg of rows) {
      if (rg.direction === "ORIGINATED") originated += 1;
      if (rg.direction === "INBOUND" || rg.received_from) received += 1;
      if (rg.status === "RELAYED" || rg.sent_to) sent += 1;
      if (rg.status === "DELIVERED") delivered += 1;
    }
    const total = originated + received + sent + delivered;
    const bpl_eligible = total >= 500 || originated + delivered >= 100;
    return { month, originated, received, sent, delivered, total, bpl_eligible };
  }
}
