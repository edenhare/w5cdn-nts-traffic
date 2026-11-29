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

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nts_e2e_"));
  const rgDir = path.join(tmpDir, "radiograms");
  const outboxDir = path.join(tmpDir, "outbox");
  const db = await TrafficDatabase.open(path.join(tmpDir, "nts_e2e.db"), rgDir, outboxDir);

  const mockFetch = async (input) => {
    const u = String(input);
    if (u.includes("callook.info/K5TST/json")) {
      return new Response(
        JSON.stringify({
          status: "VALID",
          name: "TEST OPERATOR",
          current: { callsign: "K5TST", operClass: "EXTRA" },
          address: { line1: "100 ELM ST", line2: "TYLER, TX 75702" },
          location: { gridsquare: "EM22" },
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

    // 1. Create Radiogram #101 with Callsign Lookup + Save & Add Another (#102)
    await page.click("#btnNewRg");
    await page.waitForSelector("#rgModal:not(.hidden)");
    await page.fill("#rgNumber", "101");
    await page.click('[data-hx="HXC"]');
    await page.fill("#rgToCall", "K5TST");
    await page.click("#btnLookupToCall");
    await page.waitForFunction(() => document.getElementById("rgToName")?.value === "TEST OPERATOR");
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

    // 2. Create a Book Message (1 text -> 2 addressees)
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

    // 3. Verify Workspace Panels & Dock Layout Manager (⊞ Panels)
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

    // 4. Verify clicking #appVersionPill opens Preferences directly to Backup & Updates tab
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

    // 5. Switch across all 9 W5CDN themes cleanly & verify Preferences dialog scrollbar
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

    // 6. Verify Monthly SAR modal, Keyboard Shortcuts modal, Panel Collapse & Smart Suite Switcher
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
    // Case A: 0 other apps installed -> switcher is completely hidden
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

    // Case B: Only 1 other app installed (Net Logger) -> switcher is visible and ONLY shows Net Logger (not RadioPlanner)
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

    // Case C: 2 other apps installed (Net Logger + RadioPlanner) -> switcher shows both
    const rpExe = path.join(emptyInstallRoot, "RadioPlanner", "W5CDN RadioPlanner.exe");
    fs.mkdirSync(path.dirname(rpExe), { recursive: true });
    fs.writeFileSync(rpExe, "binary");
    await page.evaluate(() => window.refreshSuiteAppSwitcher());
    const twoAppIds = await page.locator("#suiteAppSwitcher [data-suite-launch]").evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-suite-launch"))
    );
    assert.deepEqual(twoAppIds, ["Net-Logger", "RadioPlanner"], "Suite switcher must show both installed sibling apps");

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join("; ")}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join("; ")}`);
    console.log("PLAYWRIGHT_NTS_E2E_OK (2 radiograms, book message, lookup, dockable panels, update check, 9 themes, 0 browser errors)");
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
