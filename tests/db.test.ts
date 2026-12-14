/**
 * @file tests/db.test.ts — Automated test suite (db.test.ts).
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
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TrafficDatabase } from "../src/main/db";

describe("TrafficDatabase & synced radiograms folder", () => {
  let tmpDir: string;
  let dbPath: string;
  let rgDir: string;
  let db: TrafficDatabase;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nts-traffic-test-"));
    dbPath = path.join(tmpDir, "nts_traffic.db");
    rgDir = path.join(tmpDir, "radiograms");
    db = await TrafficDatabase.open(dbPath, rgDir);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates, updates, persists, and syncs .txt radiograms to disk", async () => {
    const created = db.createRadiogram({
      precedence: "P",
      hx: "c b24",
      station_of_origin: "wm5q",
      place_of_origin: "Whitehouse, TX",
      to_name: "EOC Tyler",
      to_city_state_zip: "Tyler TX 75702",
      message_text: "ARL ONE X SHELTER OPEN",
      signature: "Wayne",
      received_from: "WM5Q",
      received_at: "1622Z",
      received_mode: "VOICE",
    });

    expect(created.msg_number).toBe("1");
    expect(created.hx).toBe("HXC HXB24");
    expect(created.check_text).toBe("ARL 5");
    expect(created.svc_required).toBe(true);
    expect(created.hxb_expires_at).not.toBe("");
    expect(fs.existsSync(created.file_path)).toBe(true);

    const fileTxt = fs.readFileSync(created.file_path, "utf-8");
    expect(fileTxt).toContain("1 P HXC HXB24 WM5Q ARL 5");
    expect(fileTxt).toContain("ARL ONE X SHELTER OPEN");

    // Queue counts include follow-up due to HXC + HXB24
    const counts = db.getQueueCounts();
    expect(counts.needs_action).toBe(1);
    expect(counts.followup).toBe(1);
    expect(counts.archive).toBe(0);

    // Mark delivered + SVC sent -> moves to archive & clears follow-up
    const updated = db.updateRadiogram(created.id, {
      status: "DELIVERED",
      delivered_at: "1700Z",
      delivery_method: "PHONE",
      svc_sent_at: "1705Z",
    });
    expect(updated.status).toBe("DELIVERED");
    expect(db.getQueueCounts().followup).toBe(0);
    expect(db.getQueueCounts().archive).toBe(1);

    const logs = db.getHandlingLog(created.id);
    expect(logs.map((l) => l.action)).toContain("DELIVERED");
    expect(logs.map((l) => l.action)).toContain("SVC_SENT");

    // Reopen from disk to prove persistence
    db.close();
    db = await TrafficDatabase.open(dbPath, rgDir);
    const reloaded = db.getRadiogram(created.id);
    expect(reloaded?.msg_number).toBe("1");
    expect(reloaded?.status).toBe("DELIVERED");

    // Delete removes both DB row and synced .txt file
    expect(db.deleteRadiogram(created.id)).toBe(true);
    expect(fs.existsSync(updated.file_path)).toBe(false);
    expect(db.getRadiogram(created.id)).toBeNull();
  });

  it("creates Book Messages with sequential numbering and tracks per-member delivery", () => {
    const res = db.createBook({
      title: "East Texas SET Drill",
      precedence: "TEST R",
      hx: "HXG",
      station_of_origin: "W5CDN",
      place_of_origin: "Tyler, TX",
      message_text: "TEST MESSAGE FOR SIMULATED EMERGENCY TEST X PLEASE ACKNOWLEDGE",
      signature: "W5CDN",
      start_number: 200,
      addressees: [
        { to_name: "EOC Smith", to_callsign: "W5CDN", to_city_state_zip: "Tyler TX" },
        { to_name: "EOC Cherokee", to_callsign: "K5CHK", to_city_state_zip: "Rusk TX" },
        { to_name: "EOC Wood", to_callsign: "N5WD", to_city_state_zip: "Quitman TX" },
      ],
    });

    expect(res.members.map((m) => m.msg_number)).toEqual(["200", "201", "202"]);
    expect(res.book.member_count).toBe(3);

    db.updateRadiogram(res.members[0].id, { status: "DELIVERED" });
    db.updateRadiogram(res.members[1].id, { status: "RELAYED", sent_to: "K5CHK" });

    const books = db.listBooks();
    expect(books[0].delivered_count).toBe(1);
    expect(books[0].relayed_count).toBe(1);
    expect(db.listRadiograms("all", "", res.book.id)).toHaveLength(3);
    expect(db.listRadiograms("all", "Cherokee")).toHaveLength(1);

    const month = res.members[0].created_at.slice(0, 7);
    const sar = db.getMonthlySarStats(month);
    expect(sar.originated).toBe(3);
    expect(sar.delivered).toBe(1);
    expect(sar.sent).toBe(1);
    expect(sar.total).toBe(5);
  });

  it("persists operator, appearance, QRZ, digital routing, and backup/restore settings", async () => {
    const customDir = path.join(tmpDir, "shared_radiograms");
    const outboxDir = path.join(tmpDir, "outbox");
    const updated = db.updateSettings({
      operator_call: "k5abc",
      operator_qth: "Austin, TX",
      radiograms_dir: customDir,
      theme: "paper-warm",
      ui_font: "geometric",
      mono_font: "consolas",
      font_size: 16,
      callsign_size: 19,
      next_msg_number: 50,
      qrz_user: "w5cdn",
      qrz_pass: "secret-qrz",
      digital: {
        packet_enabled: true,
        winlink_enabled: true,
        method: "bpq_telnet",
        default_to: "TXNTS",
        bpq_host: "192.168.1.50",
        bpq_port: 8010,
        bpq_bbs_cmd: "bbs",
        bpq_user: "W5CDN",
        bpq_pass: "secret-bpq",
        bpq_nts_type: "ST",
        bpq_wl_prefix: "RMS:",
        outbox_dir: outboxDir,
      },
    });
    expect(updated.operator_call).toBe("K5ABC");
    expect(updated.theme).toBe("paper-warm");
    expect(updated.ui_font).toBe("geometric");
    expect(updated.mono_font).toBe("consolas");
    expect(updated.font_size).toBe(16);
    expect(updated.callsign_size).toBe(19);
    expect(updated.qrz_user).toBe("W5CDN");
    expect(updated.qrz_pass_set).toBe(true);
    expect(db.getSecret("qrz_pass")).toBe("secret-qrz");
    expect(updated.digital.packet_enabled).toBe(true);
    expect(updated.digital.winlink_enabled).toBe(true);
    expect(updated.digital.bpq_nts_type).toBe("ST");
    expect(updated.digital.bpq_pass_set).toBe(true);
    expect(db.getSecret("dig_bpq_pass")).toBe("secret-bpq");

    const rg = db.createRadiogram({ message_text: "TEST", to_name: "BOB" });
    expect(rg.msg_number).toBe("50");
    expect(rg.file_path.startsWith(customDir)).toBe(true);

    // Export backup, clear secrets, delete radiogram, then restore backup
    const backupFile = path.join(tmpDir, "backup.db");
    fs.writeFileSync(backupFile, Buffer.from(db.exportBackupBytes()));
    const cleared = db.updateSettings({
      clear_qrz_pass: true,
      digital: { clear_bpq_pass: true },
    });
    expect(cleared.qrz_pass_set).toBe(false);
    expect(cleared.digital.bpq_pass_set).toBe(false);
    db.deleteRadiogram(rg.id);
    expect(db.getRadiogram(rg.id)).toBeNull();

    await db.restoreBackupFromFile(backupFile);
    expect(db.getRadiogram(rg.id)?.msg_number).toBe("50");
    expect(db.getSettings().theme).toBe("paper-warm");
    expect(db.getSettings().qrz_pass_set).toBe(true);

    // ZIP backup & restore + Pre-update backup + Shared folder two-way import + Operator cache
    const zipBytes = await db.exportBackupZipBytes();
    const bakPath = await db.createPreUpdateBackup();
    expect(bakPath).not.toBeNull();
    expect(fs.existsSync(bakPath!)).toBe(true);

    db.cacheOperatorLookup({
      found: true,
      source: "qrz",
      callsign: "W5CDN",
      name: "EDEN HARE",
      address: "100 MAIN ST",
      city: "TYLER",
      state: "TX",
      zip: "75701",
      city_state_zip: "TYLER, TX 75701",
      county: "SMITH",
      qth: "TYLER, TX",
      grid: "EM22",
      lat: 32.3513,
      lon: -95.3011,
      country: "UNITED STATES",
      license_class: "EXTRA",
      email: "w5cdn@example.org",
    });
    const cachedOp = db.getCachedOperator("w5cdn");
    expect(db.isOperatorCacheFresh(cachedOp)).toBe(true);
    expect(cachedOp?.name).toBe("EDEN HARE");

    // Simulate an external radiogram created in W5CDN Net Logger inside the shared radiograms folder
    fs.mkdirSync(customDir, { recursive: true });
    fs.writeFileSync(
      path.join(customDir, "2026-11-28_NR888_K5NET_id99.txt"),
      "NR 888 P HXC K5NET 5 TYLER, TX 1800Z NOV 28\nEOC SMITH COUNTY\nTYLER, TX 75702\nBT\nEXTERNAL NET LOGGER MESSAGE TEST\nBT\nK5NET\nAR\n"
    );
    const imp = db.importSharedRadiogramsFromFolder(customDir);
    expect(imp.imported).toBe(1);
    expect(db.listRadiograms("all", "EXTERNAL NET LOGGER")).toHaveLength(1);

    const zipRes = await db.restoreBackupFromBuffer(zipBytes);
    expect(zipRes.ok).toBe(true);

    // Verify self-healing on corrupt SQLite database file on disk
    const corruptDbPath = path.join(tmpDir, "corrupt_nts.db");
    fs.writeFileSync(corruptDbPath, "CORRUPT_NON_SQLITE_BYTES");
    const healedDb = await TrafficDatabase.open(corruptDbPath, rgDir);
    expect(healedDb.getSettings().operator_call).toBeTruthy();
    healedDb.close();
    const quarantined = fs.readdirSync(tmpDir).filter((f) => f.startsWith("corrupt_nts.db.corrupt."));
    expect(quarantined.length).toBe(1);
  });

  it("synchronizes Packet & Winlink configuration two-way via shared digital-routing.json", async () => {
    const localTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nts_dig_sync_"));
    const sharedDir = path.join(localTmpDir, "W5CDN", "shared");
    const localRgDir = path.join(sharedDir, "radiograms");
    const outboxDir = path.join(sharedDir, "outbox");
    fs.mkdirSync(localRgDir, { recursive: true });
    fs.mkdirSync(outboxDir, { recursive: true });

    const localDb = await TrafficDatabase.open(path.join(localTmpDir, "nts.db"), localRgDir, outboxDir);
    try {
      // 1. Saving Packet/Winlink in NTS writes shared digital-routing.json
      localDb.updateSettings({
        digital: {
          packet_enabled: true,
          winlink_enabled: true,
          method: "bpq_telnet",
          default_to: "TXNTS",
          bpq_host: "192.168.1.50",
          bpq_port: 8010,
          bpq_user: "W5CDN",
          bpq_pass: "nts-pass-1",
          bpq_nts_type: "ST",
        },
      });
      const sharedPath = path.join(sharedDir, "digital-routing.json");
      expect(fs.existsSync(sharedPath)).toBe(true);
      const written = JSON.parse(fs.readFileSync(sharedPath, "utf-8")) as Record<string, unknown>;
      expect(written.packet_enabled).toBe(true);
      expect(written.bpq_host).toBe("192.168.1.50");
      expect(written.bpq_pass).toBe("nts-pass-1");
      expect(written.bpq_nts_type).toBe("ST");

      // 2. Updating shared digital-routing.json from Net Logger is immediately visible in NTS
      fs.writeFileSync(
        sharedPath,
        JSON.stringify({
          packet_enabled: false,
          winlink_enabled: true,
          method: "pat",
          default_to: "W5STM@winlink.org",
          bpq_host: "10.0.0.99",
          bpq_port: 8012,
          bpq_bbs_cmd: "BBS",
          bpq_user: "W5LOG",
          bpq_pass: "logger-pass-2",
          bpq_nts_type: "SP",
          bpq_wl_prefix: "RMS:",
          bpq_webmail_url: "",
          pat_url: "http://192.168.1.99:8080",
          outbox_dir: outboxDir,
          updated_at: "2099-01-01T00:00:00.000Z",
        }),
        "utf-8"
      );

      const reloaded = localDb.getSettings();
      expect(reloaded.digital.packet_enabled).toBe(false);
      expect(reloaded.digital.winlink_enabled).toBe(true);
      expect(reloaded.digital.method).toBe("pat");
      expect(reloaded.digital.default_to).toBe("W5STM@winlink.org");
      expect(reloaded.digital.pat_url).toBe("http://192.168.1.99:8080");
      expect(reloaded.digital.bpq_pass_set).toBe(true);
      expect(localDb.getSecret("dig_bpq_pass")).toBe("logger-pass-2");
    } finally {
      localDb.close();
      fs.rmSync(localTmpDir, { recursive: true, force: true });
    }
  });

  it("synchronizes QRZ credentials and invalid/verified status two-way via shared qrz-credentials.json", async () => {
    const localTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nts_qrz_sync_"));
    const sharedDir = path.join(localTmpDir, "W5CDN", "shared");
    const localRgDir = path.join(sharedDir, "radiograms");
    const outboxDir = path.join(sharedDir, "outbox");
    fs.mkdirSync(localRgDir, { recursive: true });
    fs.mkdirSync(outboxDir, { recursive: true });

    const localDb = await TrafficDatabase.open(path.join(localTmpDir, "nts.db"), localRgDir, outboxDir);
    try {
      localDb.updateSettings({ qrz_user: "W5CDN", qrz_pass: "badpass" });
      const sharedPath = path.join(sharedDir, "qrz-credentials.json");
      expect(fs.existsSync(sharedPath)).toBe(true);
      let written = JSON.parse(fs.readFileSync(sharedPath, "utf-8")) as Record<string, unknown>;
      expect(written.qrz_user).toBe("W5CDN");
      expect(written.qrz_pass).toBe("badpass");
      expect(written.qrz_status).toBe("unverified");

      localDb.setQrzVerified(false);
      written = JSON.parse(fs.readFileSync(sharedPath, "utf-8")) as Record<string, unknown>;
      expect(written.qrz_status).toBe("invalid");
      expect(localDb.getSettings().qrz_status).toBe("invalid");

      // External update from Net Logger or RadioPlanner propagates immediately to NTS
      fs.writeFileSync(
        sharedPath,
        JSON.stringify({
          qrz_user: "W5CDN",
          qrz_pass: "goodpass",
          qrz_status: "verified",
          updated_at: "2099-01-01T00:00:00.000Z",
        }),
        "utf-8"
      );
      const reloaded = localDb.getSettings();
      expect(reloaded.qrz_configured).toBe(true);
      expect(reloaded.qrz_status).toBe("verified");
      expect(reloaded.qrz_verified).toBe(true);
      expect(localDb.getSecret("qrz_pass")).toBe("goodpass");
    } finally {
      localDb.close();
      fs.rmSync(localTmpDir, { recursive: true, force: true });
    }
  });
});
