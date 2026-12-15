/**
 * @file tests/digital_and_lookup.test.ts — Automated test suite (digital_and_lookup.test.ts).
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
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APP_VERSION, TrafficDatabase } from "../src/main/db";
import { buildNtsBbsSubject, pushRadiogramDigital, testBpqTelnetConnection } from "../src/main/digital";
import { createNtsServiceLayer } from "../src/main/ipc";
import { CallsignLookupClient } from "../src/main/lookup";
import { startTestHttpServer } from "../src/main/testServer";
import type { DigitalRoutingSettings, Radiogram } from "../src/shared/types";

/**
 * Handles sample rg.
 */
function sampleRg(): Radiogram {
  return {
    id: 7,
    book_id: null,
    net_name: "TX TRAFFIC NET",
    msg_number: "105",
    precedence: "P",
    hx: "HXC",
    station_of_origin: "WM5Q",
    check_text: "5",
    place_of_origin: "TYLER, TX",
    time_filed: "1620Z",
    date_filed: "NOV 24",
    to_name: "EOC TYLER",
    to_callsign: "W5CDN",
    to_address: "100 E ELM",
    to_city_state_zip: "TYLER, TX 75702",
    to_phone: "903-555-0100",
    to_email: "eoc@example.org",
    message_text: "SHELTER OPEN X ALL CLEAR",
    signature: "WM5Q",
    direction: "INBOUND",
    status: "LISTED",
    received_from: "WM5Q",
    received_at: "1622Z",
    received_mode: "VOICE",
    sent_to: "",
    sent_at: "",
    sent_mode: "",
    delivered_at: "",
    delivery_method: "",
    delivery_notes: "",
    svc_required: true,
    svc_sent_at: "",
    hxb_expires_at: "",
    file_path: "",
    created_at: "2026-11-24T16:20:00Z",
    updated_at: "2026-11-24T16:20:00Z",
  };
}

/**
 * Starts mock BPQ server.
 */
function startMockBpqServer(): Promise<{ port: number; received: string[]; close: () => Promise<void> }> {
  const received: string[] = [];
  const server = net.createServer((socket) => {
    socket.setEncoding("utf-8");
    let stage = "user";
    socket.write("user:");
    let buf = "";
    socket.on("data", (chunk: string) => {
      buf += chunk;
      while (buf.includes("\n")) {
        const idx = buf.indexOf("\n");
        const line = buf.slice(0, idx).replace(/\r/g, "");
        buf = buf.slice(idx + 1);
        received.push(line);
        if (stage === "user") {
          stage = "pass";
          socket.write("password:");
        } else if (stage === "pass") {
          stage = "node";
          socket.write("Connected to W5CDN Node\r\n");
        } else if (line.toUpperCase() === "BBS") {
          stage = "bbs";
          socket.write("de W5CDN>\r\n");
        } else if (/^S[PT]\s+/i.test(line)) {
          stage = "subject";
          socket.write("Enter Title (only):\r\n");
        } else if (stage === "subject") {
          stage = "body";
          socket.write("Enter Message Text (end with /ex):\r\n");
        } else if (stage === "body" && line.trim().toUpperCase() === "/EX") {
          stage = "bbs";
          socket.write("Message: 42 Saved\r\nde W5CDN>\r\n");
        } else if (line.trim().toUpperCase() === "B") {
          socket.write("73 Bye\r\n");
          socket.end();
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        received,
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

describe("QRZ / Callook lookup & Digital Packet/Winlink delivery", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length) {
      await cleanups.pop()?.();
    }
  });

  it("supports QRZ XML login + lookup and Callook.info fallback", async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const parsed = new URL(String(input));
      if (parsed.hostname === "xmldata.qrz.com" && parsed.search.includes("password=")) {
        return new Response(
          "<QRZDatabase><Session><Key>KEY123</Key><SubExp>2027-01-01</SubExp></Session></QRZDatabase>",
          { status: 200 }
        );
      }
      if (parsed.hostname === "xmldata.qrz.com" && parsed.search.includes("callsign=W5CDN")) {
        return new Response(
          "<QRZDatabase><Callsign><call>W5CDN</call><fname>Eden</fname><name>Hare</name><addr1>100 Main</addr1><addr2>Tyler</addr2><state>TX</state><zip>75701</zip><grid>EM22</grid><email>w5cdn@example.org</email></Callsign></QRZDatabase>",
          { status: 200 }
        );
      }
      if (parsed.hostname === "callook.info" && parsed.pathname === "/K5TST/json") {
        return new Response(
          JSON.stringify({
            status: "VALID",
            name: "TEST OPERATOR",
            current: { callsign: "K5TST" },
            address: { line1: "200 Oak St", line2: "Austin, TX 78701" },
            location: { gridsquare: "EM10dg" },
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

    const client = new CallsignLookupClient();
    const login = await client.testQrzLogin("W5CDN", "secret", mockFetch);
    expect(login.ok).toBe(true);

    const qrzRes = await client.lookup("w5cdn", "W5CDN", "secret", mockFetch);
    expect(qrzRes.found).toBe(true);
    expect(qrzRes.source).toBe("qrz");
    expect(qrzRes.name).toBe("EDEN HARE");
    expect(qrzRes.city_state_zip).toBe("TYLER, TX 75701");

    const callookRes = await client.lookup("k5tst", "", "", mockFetch);
    expect(callookRes.found).toBe(true);
    expect(callookRes.source).toBe("callook");
    expect(callookRes.name).toBe("TEST OPERATOR");
    expect(callookRes.qth).toBe("AUSTIN, TX");
  });

  it("tests LinBPQ Telnet connection and pushes Packet (ST) & Winlink (SP RMS:) radiograms", async () => {
    const bpq = await startMockBpqServer();
    cleanups.push(bpq.close);

    const cfg: DigitalRoutingSettings = {
      packet_enabled: true,
      winlink_enabled: true,
      method: "bpq_telnet",
      default_to: "TXNTS",
      bpq_host: "127.0.0.1",
      bpq_port: bpq.port,
      bpq_bbs_cmd: "BBS",
      bpq_user: "W5CDN",
      bpq_pass_set: true,
      bpq_nts_type: "ST",
      bpq_wl_prefix: "RMS:",
      bpq_webmail_url: "",
      pat_url: "",
      outbox_dir: "",
    };

    const testRes = await testBpqTelnetConnection(cfg, "pass123");
    expect(testRes.ok).toBe(true);
    expect(testRes.transcript).toContain("Connected to W5CDN Node");

    const rg = sampleRg();
    expect(buildNtsBbsSubject(rg)).toBe("75702 TYLER TX P NR 105 W5CDN");

    const pktRes = await pushRadiogramDigital(
      rg,
      { radiogram_id: rg.id, mode: "packet", to_address: "TXNTS", bbs_type: "ST" },
      cfg,
      "pass123"
    );
    expect(pktRes.ok).toBe(true);
    expect(bpq.received).toContain("ST TXNTS");

    const wlRes = await pushRadiogramDigital(
      rg,
      { radiogram_id: rg.id, mode: "winlink", to_address: "W5STM@WINLINK.ORG" },
      cfg,
      "pass123"
    );
    expect(wlRes.ok).toBe(true);
    expect(bpq.received).toContain("SP RMS:W5STM@WINLINK.ORG");
  });

  it("stages radiogram files in Outbox folder mode", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nts-outbox-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const cfg: DigitalRoutingSettings = {
      packet_enabled: true,
      winlink_enabled: false,
      method: "outbox",
      default_to: "TXNTS",
      bpq_host: "",
      bpq_port: 8010,
      bpq_bbs_cmd: "BBS",
      bpq_user: "",
      bpq_pass_set: false,
      bpq_nts_type: "SP",
      bpq_wl_prefix: "RMS:",
      bpq_webmail_url: "",
      pat_url: "",
      outbox_dir: tmp,
    };

    const res = await pushRadiogramDigital(
      sampleRg(),
      { radiogram_id: 7, mode: "packet", to_address: "K5ABC@W5CDN" },
      cfg,
      ""
    );
    expect(res.ok).toBe(true);
    expect(res.file_path && fs.existsSync(res.file_path)).toBe(true);
    const txt = fs.readFileSync(res.file_path!, "utf-8");
    expect(txt).toContain("TO: K5ABC@W5CDN");
    expect(txt).toContain("SHELTER OPEN X ALL CLEAR");
  });

  it("handles NtsServiceLayer operations including cached lookup, updates, and backups", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nts-svc-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const db = await TrafficDatabase.open(
      path.join(tmp, "nts.db"),
      path.join(tmp, "radiograms"),
      path.join(tmp, "outbox")
    );
    cleanups.push(() => db.close());

    let callookHits = 0;
    const mockFetch = (async (input: string | URL | Request) => {
      const parsed = new URL(String(input));
      if (parsed.hostname === "xmldata.qrz.com") {
        return new Response(
          "<QRZDatabase><Session><Key>TESTKEY</Key><SubExp>2027-01-01</SubExp></Session></QRZDatabase>",
          { status: 200, headers: { "Content-Type": "application/xml" } }
        );
      }
      if (parsed.hostname === "callook.info" && parsed.pathname === "/K5CACHE/json") {
        callookHits += 1;
        return new Response(
          JSON.stringify({
            status: "VALID",
            name: "CACHED OP",
            current: { callsign: "K5CACHE" },
            address: { line1: "10 ST", line2: "TYLER, TX 75701" },
            location: { gridsquare: "EM22" },
          }),
          { status: 200 }
        );
      }
      if (parsed.pathname.endsWith("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: `v${APP_VERSION}`,
            name: `v${APP_VERSION}`,
            html_url: `https://github.com/edenhare/w5cdn-nts-traffic/releases/tag/v${APP_VERSION}`,
            assets: [],
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const svc = createNtsServiceLayer(db, { fetchImpl: mockFetch });
    const firstLookup = await svc.lookupCallsign("K5CACHE");
    expect(firstLookup.found).toBe(true);
    expect(callookHits).toBe(1);

    // Second lookup comes from 30-day SQLite operator cache without hitting network
    const secondLookup = await svc.lookupCallsign("K5CACHE");
    expect(secondLookup.found).toBe(true);
    expect(secondLookup.source).toBe("cache");
    expect(callookHits).toBe(1);

    const created = svc.createRadiogram({
      msg_number: "301",
      to_name: "CACHED OP",
      to_callsign: "K5CACHE",
      to_city_state_zip: "TYLER, TX 75701",
      message_text: "ARL FIFTY GREETINGS",
    });
    expect(svc.getDefaultBbsSubject(created.id)).toContain("NR 301");
    expect(svc.formatRadiogramText(created.id)).toContain("ARL FIFTY GREETINGS");
    expect(svc.buildSvcDraft(created.id, "delivered").message_text).toContain("ARL FORTY SEVEN");

    svc.updateSettings({
      digital: { method: "outbox", outbox_dir: path.join(tmp, "outbox") },
    });
    const digTest = await svc.testDigitalConnection();
    expect(digTest.ok).toBe(true);
    const pushRes = await svc.pushRadiogramDigital({
      radiogram_id: created.id,
      mode: "packet",
      to_address: "TXNTS",
    });
    expect(pushRes.ok).toBe(true);
    expect(svc.getRadiogram(created.id)?.status).toBe("RELAYED");

    const upd = await svc.checkUpdate();
    expect(upd.online).toBe(true);
    expect(upd.update_available).toBe(false);
    const applyRes = await svc.applyUpdate();
    expect(applyRes.ok).toBe(false);

    // Exercise remaining service methods: listArlTexts, listRadiograms, getQueueCounts, updateRadiogram, getHandlingLog, createBook, listBooks, formatBookText, getMonthlySarStats, importSharedFolder, exportBackupZipBytes, restoreBackupFromBuffer, testQrzLogin, pat digital test, deleteRadiogram
    expect(svc.listArlTexts().length).toBeGreaterThan(30);
    expect(svc.getQueueCounts().all).toBe(1);
    expect(svc.listRadiograms({ queue: "all", search: "CACHED" })).toHaveLength(1);
    svc.updateRadiogram(created.id, { status: "DELIVERED", delivered_at: "1900Z" });
    expect(svc.getHandlingLog(created.id).length).toBeGreaterThan(0);

    const bookRes = svc.createBook({
      title: "TEST BOOK",
      message_text: "BOOK TEST BODY",
      addressees: [{ to_name: "OP 1", to_city_state_zip: "TYLER TX" }],
    });
    expect(svc.listBooks()).toHaveLength(1);
    expect(svc.formatBookText(bookRes.book.id)).toContain("BOOK OF 1");
    expect(svc.getMonthlySarStats(created.created_at.slice(0, 7)).total).toBeGreaterThan(0);
    expect(svc.importSharedFolder().imported).toBe(0);

    const zipBuf = await svc.exportBackupZipBytes();
    const restoreRes = await svc.restoreBackupFromBuffer(zipBuf);
    expect(restoreRes.ok).toBe(true);

    const qrzLogin = await svc.testQrzLogin({ user: "", pass: "" });
    expect(qrzLogin.ok).toBe(false);
    expect(svc.getSettings().qrz_verified).toBe(false);

    svc.updateSettings({ qrz_user: "W5CDN", qrz_pass: "secret" });
    expect(svc.getSettings().qrz_verified).toBe(false);
    const qrzPassTest = await svc.testQrzLogin({ user: "W5CDN", pass: "secret" });
    expect(qrzPassTest.ok).toBe(true);
    expect(svc.getSettings().qrz_verified).toBe(true);
    svc.updateSettings({ operator_name: "Eden" });
    expect(svc.getSettings().qrz_verified).toBe(true);
    svc.updateSettings({ qrz_user: "W5CDN2" });
    expect(svc.getSettings().qrz_verified).toBe(false);
    svc.updateSettings({ qrz_user: "", clear_qrz_pass: true });

    svc.updateSettings({ digital: { method: "pat", pat_url: "http://127.0.0.1:8080" } });
    const patTest = await svc.testDigitalConnection();
    expect(patTest.ok).toBe(true);

    // Exercise startTestHttpServer RPC and static endpoints
    const srv = await startTestHttpServer(svc, path.resolve("src", "renderer"));
    cleanups.push(srv.close);

    const htmlResp = await fetch(`${srv.url}/`);
    expect(htmlResp.status).toBe(200);
    expect(await htmlResp.text()).toContain("W5CDN NTS Traffic Manager");
    expect((await fetch(`${srv.url}/favicon.ico`)).status).toBe(200);
    expect((await fetch(`${srv.url}/app.js`)).status).toBe(200);
    expect((await fetch(`${srv.url}/missing.png`)).status).toBe(404);

    const rpc = async (action: string, args: unknown[] = []) => {
      const r = await fetch(`${srv.url}/api/rpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, args }),
      });
      return { status: r.status, body: (await r.json()) as { ok: boolean; result?: unknown; error?: string } };
    };

    expect((await rpc("getSettings")).body.ok).toBe(true);
    expect((await rpc("updateSettings", [{ operator_call: "W5CDN" }])).body.ok).toBe(true);
    expect((await rpc("openRadiogramsFolder")).body.ok).toBe(true);
    expect((await rpc("openDataFolder")).body.ok).toBe(true);
    expect((await rpc("importSharedFolder")).body.ok).toBe(true);
    expect((await rpc("exportBackup")).body.ok).toBe(true);
    expect((await rpc("checkUpdate")).body.ok).toBe(true);
    expect((await rpc("getUpdateProgress")).body.ok).toBe(true);
    expect((await rpc("applyUpdate")).body.ok).toBe(true);
    expect((await rpc("listSuiteApps")).body.ok).toBe(true);
    expect((await rpc("launchSuiteApp", ["NotInstalled"])).body.ok).toBe(true);
    expect((await rpc("lookupCallsign", ["K5CACHE", false])).body.ok).toBe(true);
    expect((await rpc("testQrzLogin", [{ user: "", pass: "" }])).body.ok).toBe(true);
    expect((await rpc("testDigitalConnection", [{}])).body.ok).toBe(true);
    expect((await rpc("getDefaultBbsSubject", [created.id])).body.ok).toBe(true);
    expect((await rpc("listArlTexts")).body.ok).toBe(true);
    expect((await rpc("listRadiograms", [{}])).body.ok).toBe(true);
    expect((await rpc("getQueueCounts")).body.ok).toBe(true);
    expect((await rpc("getRadiogram", [created.id])).body.ok).toBe(true);
    expect((await rpc("getHandlingLog", [created.id])).body.ok).toBe(true);
    expect((await rpc("formatRadiogramText", [created.id])).body.ok).toBe(true);
    expect((await rpc("buildSvcDraft", [created.id, "delivered"])).body.ok).toBe(true);
    expect((await rpc("listBooks")).body.ok).toBe(true);
    expect((await rpc("formatBookText", [bookRes.book.id])).body.ok).toBe(true);
    expect((await rpc("getMonthlySarStats", [created.created_at.slice(0, 7)])).body.ok).toBe(true);
    expect((await rpc("printRadiograms", [[created.id], "1up"])).body.ok).toBe(true);
    const bugRpc = await rpc("buildBugReport", [
      { title: "NTS Test", error: "Failed password=ntssecret api_key=key42", context: "Unit Test" },
    ]);
    expect(bugRpc.body.ok).toBe(true);
    const bugRes = bugRpc.body.result as { repo: string; url: string; markdown: string };
    expect(bugRes.repo).toBe("edenhare/w5cdn-nts-traffic");
    expect(bugRes.url).toContain("https://github.com/edenhare/w5cdn-nts-traffic/issues/new?");
    expect(bugRes.markdown).not.toContain("ntssecret");
    expect(bugRes.markdown).not.toContain("key42");
    expect(bugRes.markdown).toContain("[REDACTED]");
    expect((await rpc("unknownAction")).status).toBe(400);

    expect(svc.deleteRadiogram(created.id)).toBe(true);
  });
});
