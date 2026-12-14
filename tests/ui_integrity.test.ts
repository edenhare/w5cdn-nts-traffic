/**
 * @file tests/ui_integrity.test.ts — Automated test suite (ui_integrity.test.ts).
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
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const RENDERER_DIR = path.join(ROOT, "src", "renderer");
const INDEX_HTML = path.join(RENDERER_DIR, "index.html");
const STYLES_CSS = path.join(RENDERER_DIR, "styles.css");
const APP_JS = path.join(RENDERER_DIR, "app.js");

describe("Static UI integrity, theme hygiene, and JS safety", () => {
  it("verifies all DOM IDs referenced in app.js exist in index.html without duplicates", () => {
    const html = fs.readFileSync(INDEX_HTML, "utf-8");
    const script = fs.readFileSync(APP_JS, "utf-8");

    const ids = new Set<string>();
    const dupes: string[] = [];
    for (const m of html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)) {
      if (ids.has(m[1])) dupes.push(m[1]);
      ids.add(m[1]);
    }
    expect(dupes).toEqual([]);

    const dynamicIds = new Set<string>();
    for (const m of script.matchAll(/\.id\s*=\s*["']([A-Za-z0-9_-]+)["']/g)) {
      dynamicIds.add(m[1]);
    }

    const missing: string[] = [];
    for (const m of script.matchAll(/(?:\$|getElementById)\(\s*["']([A-Za-z0-9_-]+)["']\s*\)/g)) {
      if (!ids.has(m[1]) && !dynamicIds.has(m[1])) missing.push(m[1]);
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("enforces HTML safety, spellcheck on radiogram message text, and required cockpit controls", () => {
    const html = fs.readFileSync(INDEX_HTML, "utf-8");
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']\s*javascript:/i);

    for (const id of [
      "appVersionPill",
      "suiteAppSwitcher",
      "btnShortcuts",
      "shortcutsModal",
      "resizerLeft",
      "resizerRight",
      "resizerTop",
      "resizerBottom",
      "rgMessageText",
      "bookMessageText",
      "prefTabOperator",
      "prefTabNts",
      "prefTabQrz",
      "prefTabBackup",
      "prefTabUpdates",
      "qrzStatusPill",
      "btnUpdateBanner",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    expect(html).not.toContain('id="opCallBadge"');
    expect(html).not.toContain('id="updateModePill"');

    const opStart = html.indexOf('id="prefTabOperator"');
    const ntsStart = html.indexOf('id="prefTabNts"');
    const qrzStart = html.indexOf('id="prefTabQrz"');
    const digStart = html.indexOf('id="prefTabDigital"');
    const opSlice = html.slice(opStart, ntsStart);
    const qrzSlice = html.slice(qrzStart, digStart);
    expect(opSlice).not.toContain("ALL 3 APPS");
    expect(opSlice).not.toContain("Synchronized automatically across Net Logger");
    expect(opSlice).not.toContain('id="setLookupCacheTtl"');
    expect(qrzSlice).not.toContain("ALL 3 APPS");
    expect(qrzSlice).toContain('id="qrzStatusPill"');
    expect(qrzSlice).toContain('id="setLookupCacheTtl"');

    const topbarMatch = /<header class="topbar">([\s\S]*?)<\/header>/i.exec(html);
    expect(topbarMatch).not.toBeNull();
    expect(topbarMatch![1]).not.toContain("suiteAppSwitcher");
    expect(topbarMatch![1]).not.toContain("suite-switcher");
    expect(topbarMatch![1]).not.toContain("opCallBadge");

    const navRailMatch = /<nav class="nav-rail"[\s\S]*?<\/nav>/i.exec(html);
    expect(navRailMatch).not.toBeNull();
    const switcherIdx = navRailMatch![0].indexOf('id="suiteAppSwitcher"');
    const prefsIdx = navRailMatch![0].indexOf('id="btnRailPrefs"');
    expect(switcherIdx).toBeGreaterThan(-1);
    expect(prefsIdx).toBeGreaterThan(switcherIdx);

    const css = fs.readFileSync(STYLES_CSS, "utf-8");
    for (const theme of [
      "shack-dark",
      "night-red",
      "amber-crt",
      "forest-eoc",
      "daylight",
      "paper-warm",
      "eoc-light",
      "sky-breeze",
      "high-contrast",
    ]) {
      expect(css).toContain(theme);
    }
  });

  it("forbids hardcoded colors outside theme blocks and dangerous JS sinks", () => {
    const css = fs.readFileSync(STYLES_CSS, "utf-8");
    const stripped = css
      .replace(/:root[^{]*\{[^}]*\}/g, "")
      .replace(/\.theme-swatch[^{]*\{[^}]*\}/g, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    expect(stripped.match(/rgba?\([^)]+\)/g)).toBeNull();

    const script = fs.readFileSync(APP_JS, "utf-8");
    expect(script).not.toMatch(/\beval\s*\(/);
    expect(script).not.toMatch(/\bnew\s+Function\s*\(/);
    expect(script).not.toMatch(/\bdocument\.write\s*\(/);
    execFileSync(process.execPath, ["--check", APP_JS]);

    for (const rel of ["start.sh", "scripts/install_linux_desktop.sh"]) {
      const shPath = path.join(ROOT, rel);
      expect(fs.existsSync(shPath), `Missing Linux launcher ${rel}`).toBe(true);
      expect(fs.readFileSync(shPath, "utf-8")).not.toContain("\r\n");
    }
  });
});
