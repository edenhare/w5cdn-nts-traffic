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
    const u = String(input);
    if (u.includes("callook.info/")) {
      const m = u.match(/callook\.info\/([A-Z0-9]+)\/json/i);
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
    if (u.endsWith("/releases/latest")) {
      return new Response(
        JSON.stringify({
          tag_name: "v0.1.0",
          name: "W5CDN NTS Traffic Manager v0.1.0",
          html_url: "https://github.com/edenhare/w5cdn-nts-traffic/releases/tag/v0.1.0",
          published_at: "2026-11-28T00:00:00Z",
          body: "Initial release",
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

    // 1. Create Radiogram #101 with Callsign Lookup + Origin Lookup + Save & Add Another (#102) (CMP-01..CMP-04)
    await page.click("#btnNewRg");
    await page.waitForSelector("#rgModal:not(.hidden)");
    await page.fill("#rgNumber", "101");
    await page.click('[data-hx="HXC"]');
    await page.fill("#rgOrigin", "K5ORG");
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

    // 6. Verify clicking #appVersionPill opens Preferences directly to Backup & Updates tab (UPD-01)
    await page.click("#appVersionPill");
    await page.waitForSelector("#settingsModal:not(.hidden)");
    const sysVisible = await page.evaluate(
      () => !document.getElementById("prefTabSystem").classList.contains("hidden")
    );
    assert.ok(sysVisible, "Clicking #appVersionPill should open Preferences to Backup & Updates tab");
    await page.click("#btnCheckUpdate");
    await page.waitForFunction(() =>
      document.getElementById("updateStatusText")?.textContent?.includes("up to date")
    );

    // 7. Switch across all 9 W5CDN themes, Shared Suite Config Groups 1-2 & Digital Outbox (THM-01, STE-03, STE-04, DIG-01)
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
    await page.selectOption("#setDefPrec", "P");
    await page.fill("#setDefHx", "HXG");
    await page.fill("#setAutoSyncSec", "15");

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
    await page.click('#shortcutsModal [data-close="shortcutsModal"]');
    await page.waitForSelector("#shortcutsModal", { state: "hidden" });

    // Collapsible dock panel toggle
    await page.click('[data-panel-collapse="queues"]');
    assert.ok(await page.evaluate(() => document.getElementById("panelQueues").classList.contains("pane-collapsed")));
    await page.click('[data-panel-collapse="queues"]');
    assert.ok(!(await page.evaluate(() => document.getElementById("panelQueues").classList.contains("pane-collapsed"))));

    // Smart Suite App Switcher:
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
    assert.deepEqual(twoAppIds, ["Net-Logger", "RadioPlanner"], "Suite switcher must show both installed sibling apps");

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
    await page.click('[data-pref-tab="operator"]');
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
