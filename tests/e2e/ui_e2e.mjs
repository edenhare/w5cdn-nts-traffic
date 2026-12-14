/**
 * @file tests/e2e/ui_e2e.mjs — End-to-end Playwright browser test suite verifying all manual test plan actions and 100% of UI DOM elements.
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
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  try {
    ({ chromium } = require(path.resolve("..", "w5cdn-radio-planner", "node_modules", "playwright")));
  } catch {
    ({ chromium } = require(path.resolve("..", "w5cdn-net-logger", "node_modules", "playwright")));
  }
}
const { TrafficDatabase } = require("../../dist/main/db.js");
const { createNtsServiceLayer } = require("../../dist/main/ipc.js");
const { startTestHttpServer } = require("../../dist/main/testServer.js");

/**
 * Handles run asynchronously.
 */
async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nts_e2e_"));
  const rgDir = path.join(tmpDir, "radiograms");
  const outboxDir = path.join(tmpDir, "outbox");
  fs.mkdirSync(rgDir, { recursive: true });
  fs.mkdirSync(outboxDir, { recursive: true });
  const db = await TrafficDatabase.open(path.join(tmpDir, "nts_e2e.db"), rgDir, outboxDir);

  const mockFetch = async (input) => {
    const parsed = new URL(String(input));
    if (parsed.hostname === "xmldata.qrz.com") {
      if (parsed.search.includes("password=badpass")) {
        return new Response(
          "<QRZDatabase><Session><Error>Username/password incorrect</Error></Session></QRZDatabase>",
          { status: 200, headers: { "Content-Type": "application/xml" } }
        );
      }
      return new Response(
        "<QRZDatabase><Session><Key>E2EKEY</Key><SubExp>2027-01-01</SubExp></Session></QRZDatabase>",
        { status: 200, headers: { "Content-Type": "application/xml" } }
      );
    }
    if (parsed.hostname === "callook.info") {
      const m = parsed.pathname.match(/^\/([A-Z0-9]+)\/json$/i);
      const call = m ? m[1].toUpperCase() : "K5TST";
      return new Response(
        JSON.stringify({
          status: "VALID",
          name: call === "K5TST" ? "TEST OPERATOR" : `${call} OPERATOR`,
          current: { callsign: call, operClass: "EXTRA" },
          address: { line1: "100 ELM ST", line2: "TYLER, TX 75702" },
          location: { gridsquare: "EM22" },
          otherInfo: { gridsquare: "EM22", county: "Smith" },
        }),
        { status: 200 }
      );
    }
    if (parsed.pathname.endsWith("/releases/latest")) {
      return new Response(
        JSON.stringify({
          tag_name: "v0.4.1",
          name: "W5CDN NTS Traffic Manager v0.4.1",
          html_url: "https://github.com/edenhare/w5cdn-nts-traffic/releases/tag/v0.4.1",
          published_at: "2026-12-14T00:00:00Z",
          body: "Automated E2E update release",
          assets: [],
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const svc = createNtsServiceLayer(db, { fetchImpl: mockFetch });
  const srv = await startTestHttpServer(svc, path.resolve("dist", "renderer"));
  const browser = await chromium.launch({ headless: true });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(srv.url, { waitUntil: "networkidle" });
    const title = await page.title();
    assert.ok(title.includes("W5CDN NTS Traffic Manager"), `Unexpected title: ${title}`);
    assert.equal(
      await page.evaluate(() => ({
        queuesActive: document.getElementById("btnRailToggleQueues")?.classList.contains("active"),
        detailActive: document.getElementById("btnRailToggleDetail")?.classList.contains("active"),
      })).then((r) => r.queuesActive || r.detailActive),
      false,
      "Queues and Inspector rail buttons should not appear selected (blue/active) on startup"
    );

    // 1. Create Radiogram #101 with Direction <-> Origin auto-sync, Callsign Lookup + Origin Lookup + Save & Add Another (#102)
    await page.click("#btnNewRg");
    await page.waitForSelector("#rgModal:not(.hidden)");
    assert.equal(await page.inputValue("#rgDirection"), "ORIGINATED", "New radiogram should start Outbound (ORIGINATED)");
    assert.equal(await page.inputValue("#rgOrigin"), "W5CDN", "Outbound radiogram should default Station of Origin to operator call");
    await page.fill("#rgNumber", "101");
    await page.click('[data-hx="HXC"]');
    await page.fill("#rgOrigin", "K5ORG");
    assert.equal(await page.inputValue("#rgDirection"), "INBOUND", "Non-operator Station of Origin must switch Direction to INBOUND");
    await page.selectOption("#rgDirection", "ORIGINATED");
    assert.equal(await page.inputValue("#rgOrigin"), "W5CDN", "Selecting Outbound (ORIGINATED) must set Station of Origin to operator call");
    await page.fill("#rgOrigin", "K5ORG");
    assert.equal(await page.inputValue("#rgDirection"), "INBOUND", "Re-entering non-operator Station of Origin must switch Direction back to INBOUND");
    await page.click("#btnLookupOriginCall");
    await page.waitForFunction(() => document.getElementById("rgPlace")?.value.includes("TYLER"));
    await page.fill("#rgToCall", "K5TST");
    await page.click("#btnLookupToCall");
    await page.waitForFunction(() => document.getElementById("rgToName")?.value === "TEST OPERATOR");
    await page.selectOption("#arlPicker", "ARL FIFTY");
    await page.click("#btnInsertX");
    await page.fill("#rgMessageText", "ARL FIFTY ONE WELCOME TO NTS");
    await page.waitForFunction(() => document.getElementById("rgCheckBadge")?.textContent === "ARL 6");
    await page.click("#btnSaveAddAnother");
    await page.waitForFunction(() => document.getElementById("rgNumber")?.value === "102");
    await page.fill("#rgToName", "EOC SMITH COUNTY");
    await page.fill("#rgMessageText", "SHELTER ONE OPEN X ALL CLEAR");
    await page.click('#rgForm button[type="submit"]');
    await page.waitForSelector("#rgModal", { state: "hidden" });

    const rowCount = await page.locator("#rgTbody tr").count();
    assert.equal(rowCount, 2, `Expected 2 radiograms in queue, got ${rowCount}`);

    // 2. Queue Filters, Search, Detail Inspector, Quick Status & One-Click SVC Draft (QUE-01..QUE-03)
    await page.click('[data-queue="followup"]');
    await page.waitForTimeout(100);
    assert.ok((await page.locator("#rgTbody tr[data-rg-id]").count()) >= 1, "Follow-up queue should list HXC message");
    await page.click('[data-queue="all"]');
    await page.fill("#searchInput", "WELCOME TO NTS");
    await page.waitForTimeout(100);
    assert.equal(await page.locator("#rgTbody tr[data-rg-id]").count(), 1, "Search should match NR 101");
    await page.fill("#searchInput", "");
    await page.waitForTimeout(100);

    // Click NR 101 row to open Detail Inspector, mark DELIVERED, verify audit log, and generate SVC
    await page.locator("#rgTbody tr[data-rg-id]").last().click();
    await page.waitForSelector("#detailContent:not(.hidden)");
    await page.click('[data-quick-status="DELIVERED"]');
    await page.waitForFunction(() => document.getElementById("detailMeta")?.textContent?.includes("DELIVERED"));
    assert.ok((await page.textContent("#detailLogs")).includes("DELIVERED"), "Handling Audit Log should show DELIVERED");

    await page.click("#btnSvcDelivered");
    await page.waitForSelector("#rgModal:not(.hidden)");
    assert.ok((await page.inputValue("#rgMessageText")).includes("ARL FORTY SEVEN"), "SVC Delivered draft should contain ARL FORTY SEVEN");
    await page.click('#rgForm button[type="submit"]');
    await page.waitForSelector("#rgModal", { state: "hidden" });

    // 3. Create a Book Message (1 text -> 2 addressees) & filter by Book card (BOK-01, BOK-02)
    await page.click("#btnNewBook");
    await page.waitForSelector("#bookModal:not(.hidden)");
    await page.fill("#bookTitle", "SET DRILL BULLETIN");
    await page.fill("#bookMessageText", "SIMULATED EMERGENCY TEST IN PROGRESS");
    await page.fill(
      "#bookAddressees",
      "EOC TYLER | W5CDN | 100 E ELM | TYLER TX 75702 | 903-555-0100\nRED CROSS | K5RC | 200 OAK | TYLER TX 75701 | 903-555-0199"
    );
    await page.click('#bookForm button[type="submit"]');
    await page.waitForSelector("#bookModal", { state: "hidden" });
    assert.equal(await page.locator("#booksList .book-card").count(), 1);

    await page.click("#booksList .book-card[data-book-id]");
    await page.waitForTimeout(100);
    assert.equal(await page.locator("#rgTbody tr[data-rg-id]").count(), 2, "Clicking Book card should filter queue to 2 book members");
    await page.click("#booksList .book-card[data-book-id]");
    await page.waitForTimeout(100);

    // 4. Shared Folder Auto-Sync import (STE-05)
    fs.writeFileSync(
      path.join(rgDir, "RG-199-EXTERNAL.txt"),
      [
        "199 R HXG W5EXT 7 TYLER TX 1430Z NOV 29",
        "TO: EXTERNAL SYNC TEST W5EXT",
        "300 ELM ST",
        "TYLER TX 75701",
        "BT",
        "SHARED FOLDER LIVE SYNC TEST X 73",
        "BT",
        "W5EXT",
      ].join("\n"),
      "utf8"
    );
    await page.click("#btnSyncSharedFolder");
    await page.waitForFunction(() => Number(document.getElementById("cntAll")?.textContent || "0") >= 6);

    // 5. Verify Workspace Panels & Dock Layout Manager (⊞ Panels) (DOCK-01)
    await page.click("#btnOpenPanels");
    await page.waitForSelector("#panelsModal:not(.hidden)");
    await page.click('[data-layout-preset="wideQueue"]');
    assert.ok(
      await page.evaluate(() => document.getElementById("panelQueues").parentElement.id === "dockTop"),
      "Expected panelQueues to move to dockTop in wideQueue preset"
    );
    await page.click('[data-layout-preset="standard"]');
    assert.ok(
      await page.evaluate(() => document.getElementById("panelQueues").parentElement.id === "dockLeft"),
      "Expected panelQueues to return to dockLeft in standard preset"
    );
    await page.click('#panelsModal [data-close="panelsModal"]');
    await page.waitForSelector("#panelsModal", { state: "hidden" });

    // 6. Verify startup update pill, Configuration Required QRZ pill & dedicated Updates / QRZ views (UPD-01)
    assert.equal(
      await page.evaluate(() => Boolean(document.getElementById("opCallBadge"))),
      false,
      "Topbar must not contain opCallBadge"
    );
    await page.waitForSelector("#btnUpdateBanner:not(.hidden)");
    assert.equal(
      (await page.textContent("#btnUpdateBanner"))?.trim(),
      "Update 0.4.1 is available",
      "Startup update check should render topbar update pill with version"
    );
    await page.click("#btnUpdateBanner");
    await page.waitForSelector("#settingsModal:not(.hidden)");
    assert.ok(
      await page.isVisible("#prefTabUpdates"),
      "Clicking update pill should open Preferences directly to Updates view"
    );
    await page.click("#btnCheckUpdate");
    await page.waitForFunction(() =>
      document.getElementById("updateStatusText")?.textContent?.includes("0.4.1")
    );
    await page.click("#btnCancelPrefsTop");
    await page.waitForSelector("#settingsModal", { state: "hidden" });

    assert.equal(await page.isVisible("#lookupSourcePill"), true, "Unconfigured QRZ pill should be visible");
    assert.equal((await page.textContent("#lookupSourcePill"))?.trim(), "Configuration Required");
    await page.click("#lookupSourcePill");
    await page.waitForSelector("#settingsModal:not(.hidden)");
    assert.ok(await page.isVisible("#prefTabQrz"), "Clicking Configuration Required pill should open QRZ Lookup view");
    assert.ok(await page.isVisible("#setLookupCacheTtl"), "Lookup Cache TTL should live in QRZ Lookup view");
    assert.equal((await page.textContent("#qrzStatusPill"))?.trim(), "Unverified");

    // Verify left-rail buttons inherit --font-size (matching Net Logger typography)
    const railFontCheck = await page.evaluate(() => {
      const btn = document.querySelector(".nav-rail .rail-btn");
      const label = document.querySelector(".nav-rail .rail-label");
      const rootFs = Number.parseFloat(window.getComputedStyle(document.body).fontSize);
      const btnFs = btn ? Number.parseFloat(window.getComputedStyle(btn).fontSize) : 0;
      const labelWeight = label ? window.getComputedStyle(label).fontWeight : "";
      return { rootFs, btnFs, labelWeight };
    });
    assert.equal(railFontCheck.btnFs, railFontCheck.rootFs, "Left rail button must inherit body --font-size like Net Logger");
    assert.equal(railFontCheck.labelWeight, "700", "Left rail label must use font-weight 700 like Net Logger");

    // Test failed QRZ login -> Invalid (keeping Configuration Required visible), edit password -> Unverified, test good login -> Verified, edit user -> Unverified
    await page.fill("#setQrzUser", "W5CDN");
    await page.fill("#setQrzPass", "badpass");
    await page.click("#btnTestQrz");
    await page.waitForFunction(() => document.getElementById("qrzStatusPill")?.textContent?.trim() === "Invalid");
    assert.equal(
      await page.evaluate(() => !document.getElementById("lookupSourcePill")?.classList.contains("hidden")),
      true,
      "Invalid QRZ login must keep Configuration Required pill active"
    );
    await page.fill("#setQrzPass", "test-secret");
    assert.equal((await page.textContent("#qrzStatusPill"))?.trim(), "Unverified");
    await page.click("#btnTestQrz");
    await page.waitForFunction(() => document.getElementById("qrzStatusPill")?.textContent?.trim() === "Verified");
    assert.equal(
      await page.evaluate(() => document.getElementById("lookupSourcePill")?.classList.contains("hidden")),
      true,
      "Verified QRZ login must hide Configuration Required pill"
    );
    await page.fill("#setQrzUser", "W5CDN2");
    assert.equal((await page.textContent("#qrzStatusPill"))?.trim(), "Unverified");
    await page.fill("#setQrzUser", "W5CDN");
    await page.fill("#setQrzPass", "test-secret");
    await page.click("#btnTestQrz");
    await page.waitForFunction(() => document.getElementById("qrzStatusPill")?.textContent?.trim() === "Verified");

    // 7. Switch across all 9 W5CDN themes, Operator/Station, NTS / Radiograms, Backup & Digital Outbox (THM-01, STE-03, STE-04, DIG-01)
    const qrzPrefsRect = await page.$eval("#settingsModal .modal", (el) => {
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height) };
    });
    await page.click('[data-pref-tab="appearance"]');
    const appearancePrefsRect = await page.$eval("#settingsModal .modal", (el) => {
      const r = el.getBoundingClientRect();
      return { width: Math.round(r.width), height: Math.round(r.height) };
    });
    assert.equal(appearancePrefsRect.width, qrzPrefsRect.width, "NTS Preferences modal width must stay constant across views");
    assert.equal(appearancePrefsRect.height, qrzPrefsRect.height, "NTS Preferences modal height must stay constant across views");
    await page.click('[data-pref-tab="operator"]');
    const prefScrollCheck = await page.evaluate(() => {
      const body = document.querySelector("#settingsModal .modal-body");
      const style = window.getComputedStyle(body);
      return {
        overflowY: style.overflowY,
        clientHeight: body.clientHeight,
        scrollHeight: body.scrollHeight,
      };
    });
    assert.equal(prefScrollCheck.overflowY, "scroll", "Expected Preferences modal-body overflow-y: scroll");
    assert.ok(prefScrollCheck.clientHeight > 0, "Expected Preferences modal-body to have bounded height");

    await page.fill("#setOpCall", "W5CDN");
    await page.click("#btnPrefLookupOpCall");
    await page.waitForFunction(() => document.getElementById("setOpName")?.value.includes("W5CDN OPERATOR"));

    await page.click('[data-pref-tab="nts"]');
    assert.ok(await page.isVisible("#prefTabNts"), "NTS / Radiograms view should be visible");
    await page.selectOption("#setDefPrec", "P");
    await page.fill("#setDefHx", "HXG");
    await page.fill("#setAutoSyncSec", "15");

    await page.click('[data-pref-tab="backup"]');
    assert.ok(await page.isVisible("#btnExportBackup"), "Backup & Restore view should show backup buttons");

    await page.click('[data-pref-tab="digital"]');
    await page.check("#setDigPacket");
    await page.check("#setDigWinlink");
    await page.selectOption("#setDigMethod", "outbox");
    await page.fill("#setOutboxDir", outboxDir);
    await page.click("#btnTestDigital");
    await page.waitForSelector("#digitalTestBanner:not(.hidden)");

    await page.click('[data-pref-tab="appearance"]');
    for (const theme of [
      "daylight", "paper-warm", "eoc-light", "sky-breeze",
      "shack-dark", "night-red", "amber-crt", "forest-eoc", "high-contrast",
    ]) {
      await page.click(`[data-theme-pick="${theme}"]`);
      const cur = await page.evaluate(() => document.documentElement.dataset.theme);
      assert.equal(cur, theme, `Expected theme ${theme}, got ${cur}`);
    }
    await page.click('[data-theme-pick="shack-dark"]');
    await page.click('#settingsForm button[type="submit"]');
    await page.waitForSelector("#settingsModal", { state: "hidden" });
    assert.equal(
      await page.isVisible("#lookupSourcePill"),
      false,
      "Configuration Required pill must be hidden once QRZ preferences are configured"
    );

    // Reopen QRZ Lookup and confirm persisted Verified pill
    await page.click("#btnSettings");
    await page.waitForSelector("#settingsModal:not(.hidden)");
    await page.click('[data-pref-tab="qrz"]');
    assert.equal((await page.textContent("#qrzStatusPill"))?.trim(), "Verified");
    await page.click("#btnCancelPrefsTop");
    await page.waitForSelector("#settingsModal", { state: "hidden" });

    // 8. Push Radiogram via Packet BBS / Outbox & Backup ZIP Round-Trip (DIG-02, BAK-01)
    await page.locator("#rgTbody tr[data-rg-id]").first().click();
    await page.waitForSelector("#btnPushPacket:not(.hidden)");
    await page.click("#btnPushPacket");
    await page.waitForSelector("#digitalPushModal:not(.hidden)");
    await page.fill("#pushToPacket", "W5BBS@W5BBS.#NTX.TX.USA.NOAM");
    await page.click('#digitalPushForm button[type="submit"]');
    await page.waitForSelector("#pushResultBanner.ok");
    await page.click('[data-close="digitalPushModal"]');
    await page.waitForSelector("#digitalPushModal", { state: "hidden" });
    assert.ok(fs.readdirSync(outboxDir).length >= 1, "Digital push in outbox mode should create an outbound message file");

    const zipBytes = await svc.exportBackupZipBytes();
    assert.ok(zipBytes.byteLength > 100, "Backup ZIP bytes should be non-empty");
    const restoreRes = await svc.restoreBackupFromBuffer(zipBytes);
    assert.equal(restoreRes.ok, true, "Restore backup ZIP should succeed");

    // 9. Verify Monthly SAR modal, Keyboard Shortcuts modal, Panel Collapse & Smart Suite Switcher (SAR-01, A11Y-01, STE-01..02)
    await page.click("#btnSarModal");
    await page.waitForSelector("#sarModal:not(.hidden)");
    const sarText = await page.locator("#sarGrid").innerText();
    assert.ok(sarText.includes("Originated (O)"), "SAR grid missing Originated card");
    await page.click('#sarModal [data-close="sarModal"]');
    await page.waitForSelector("#sarModal", { state: "hidden" });

    // Keyboard Shortcuts Modal
    await page.click("#btnShortcuts");
    await page.waitForSelector("#shortcutsModal:not(.hidden)");
    assert.ok((await page.locator("#shortcutsModal .shortcut-item").count()) >= 8);
    assert.equal(await page.isVisible("#btnHelpReportBug"), true, "Help modal should include Report Bug on GitHub button");
    await page.click('#shortcutsModal [data-close="shortcutsModal"]');
    await page.waitForSelector("#shortcutsModal", { state: "hidden" });

    // Persistent error acknowledgement dialog
    await page.evaluate(() => window.showErrorDialog("Backup Restore Error", "NTS error detail for copy test", "Backup & Restore"));
    await page.waitForSelector("#errorAlertBackdrop:not(.hidden)");
    assert.equal((await page.textContent("#errorAlertMessage"))?.trim(), "NTS error detail for copy test");
    assert.equal(await page.isVisible("#btnErrorCopy"), true, "Error dialog should show Copy Error button");
    assert.equal(await page.isVisible("#btnErrorReportBug"), true, "Error dialog should show Report Bug on GitHub button");
    await page.click("#btnErrorDismiss");
    await page.waitForSelector("#errorAlertBackdrop", { state: "hidden" });

    // Collapsible dock panel toggle
    await page.click('[data-panel-collapse="queues"]');
    assert.ok(await page.evaluate(() => document.getElementById("panelQueues").classList.contains("pane-collapsed")));
    await page.click('[data-panel-collapse="queues"]');
    assert.ok(!(await page.evaluate(() => document.getElementById("panelQueues").classList.contains("pane-collapsed"))));

    // Left-Rail Sibling Tools Launcher:
    assert.equal(
      await page.evaluate(() => Boolean(document.querySelector(".topbar #suiteAppSwitcher, .topbar .suite-switcher"))),
      false,
      "Topbar must not contain any suite switcher"
    );
    assert.equal(
      await page.evaluate(() => {
        const sw = document.getElementById("suiteAppSwitcher");
        const nav = document.querySelector(".nav-rail");
        const prefsBtn = document.getElementById("btnRailPrefs");
        return Boolean(
          sw &&
          nav &&
          prefsBtn &&
          nav.contains(sw) &&
          (sw.compareDocumentPosition(prefsBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
        );
      }),
      true,
      "Sibling tools launcher must live in the left rail just above Prefs"
    );
    const emptyInstallRoot = path.join(tmpDir, "empty-suite-install");
    fs.mkdirSync(emptyInstallRoot, { recursive: true });
    svc.setSuiteDiscoveryOptions({
      sharedDir: path.join(tmpDir, "empty-shared"),
      installRoots: [emptyInstallRoot],
      workspaceParentDir: emptyInstallRoot,
      includeDefaultInstallRoots: false,
    });
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    assert.ok(
      await page.evaluate(() => document.getElementById("suiteAppSwitcher").classList.contains("hidden")),
      "Suite switcher must be hidden when 0 other apps are installed"
    );

    const netLoggerExe = path.join(emptyInstallRoot, "NetLogger", "W5CDN Net Logger.exe");
    fs.mkdirSync(path.dirname(netLoggerExe), { recursive: true });
    fs.writeFileSync(netLoggerExe, "binary");
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    assert.ok(
      !(await page.evaluate(() => document.getElementById("suiteAppSwitcher").classList.contains("hidden"))),
      "Suite switcher must be visible when 1 other app is installed"
    );
    const oneAppIds = await page.locator("#suiteAppSwitcher [data-suite-launch]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-suite-launch"))
    );
    assert.deepEqual(oneAppIds, ["Net-Logger"], "Suite switcher must only show installed app (Net-Logger)");

    const rpExe = path.join(emptyInstallRoot, "RadioPlanner", "W5CDN RadioPlanner.exe");
    fs.mkdirSync(path.dirname(rpExe), { recursive: true });
    fs.writeFileSync(rpExe, "binary");
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    const twoAppIds = await page.locator("#suiteAppSwitcher [data-suite-launch]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-suite-launch"))
    );
    const twoAppLabels = await page.locator("#suiteAppSwitcher [data-suite-launch] .rail-label").evaluateAll((els) =>
      els.map((e) => (e.textContent || "").trim())
    );
    assert.deepEqual(twoAppIds, ["RadioPlanner", "Net-Logger"], "NTS left rail must order sibling apps as Planner, Logger");
    assert.deepEqual(twoAppLabels, ["Planner", "Logger"], "NTS left rail labels must be Planner, Logger");

    // 10. Exhaustive UI Element & Interactive Control Audit (every [id] in index.html & every $(...) in app.js)
    const htmlSource = fs.readFileSync(path.resolve("src", "renderer", "index.html"), "utf8");
    const appJsSource = fs.readFileSync(path.resolve("src", "renderer", "app.js"), "utf8");
    const htmlIds = [...htmlSource.matchAll(/\s+id="([^"]+)"/g)].map((m) => m[1]);
    const jsIds = [...appJsSource.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
    const allExpectedIds = [...new Set([...htmlIds, ...jsIds])];

    const uiAudit = await page.evaluate((expectedIds) => {
      const missingIds = expectedIds.filter((id) => !document.getElementById(id));
      const interactiveEls = Array.from(
        document.querySelectorAll("button, input, select, textarea, details, [role='tab'], [role='dialog']")
      );
      const unlabeledButtons = Array.from(document.querySelectorAll("button")).filter((btn) => {
        const txt = (btn.textContent || "").trim();
        const title = (btn.getAttribute("title") || "").trim();
        const aria = (btn.getAttribute("aria-label") || "").trim();
        return !txt && !title && !aria;
      });
      return {
        checkedIds: expectedIds.length,
        missingIds,
        interactiveCount: interactiveEls.length,
        unlabeledButtons: unlabeledButtons.map((b) => b.id || b.className || b.outerHTML.slice(0, 60)),
      };
    }, allExpectedIds);

    assert.ok(uiAudit.checkedIds >= 100, `Expected >= 100 unique UI element IDs, checked ${uiAudit.checkedIds}`);
    assert.deepEqual(uiAudit.missingIds, [], `Missing DOM element IDs: ${uiAudit.missingIds.join(", ")}`);
    assert.ok(uiAudit.interactiveCount >= 140, `Expected >= 140 interactive UI controls, found ${uiAudit.interactiveCount}`);
    assert.deepEqual(uiAudit.unlabeledButtons, [], `Unlabeled buttons found: ${uiAudit.unlabeledButtons.join(", ")}`);

    // Exercise secret show/hide toggles, typography selects/sliders, and panel visibility toggles
    await page.click("#btnSettings");
    await page.waitForSelector("#settingsModal:not(.hidden)");
    await page.selectOption("#setUiFont", "humanist");
    await page.selectOption("#setMonoFont", "consolas");
    await page.fill("#setFontSize", "15");
    await page.dispatchEvent("#setFontSize", "input");
    await page.fill("#setCallsignSize", "16");
    await page.dispatchEvent("#setCallsignSize", "input");
    await page.click('[data-pref-tab="qrz"]');
    await page.click('[data-toggle-secret="setQrzPass"]');
    assert.equal(await page.getAttribute("#setQrzPass", "type"), "text", "Secret toggle should reveal password input");
    await page.click('[data-toggle-secret="setQrzPass"]');
    assert.equal(await page.getAttribute("#setQrzPass", "type"), "password", "Secret toggle should hide password input");
    await page.click("#btnCancelPrefs");
    await page.waitForSelector("#settingsModal", { state: "hidden" });

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join("; ")}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
    console.log(
      `PLAYWRIGHT_NTS_E2E_OK (${uiAudit.checkedIds} element IDs & ${uiAudit.interactiveCount} interactive controls verified, 0 browser errors)`
    );
  } finally {
    await browser.close();
    await srv.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("PLAYWRIGHT_NTS_E2E_FAILED:", err);
  process.exit(1);
});
