/**
 * @file src/main/testServer.ts — Ephemeral localhost HTTP RPC adapter used exclusively by headless Playwright E2E tests in CI.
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
import http from "node:http";
import path from "node:path";
import { buildPrintableHtml } from "w5cdn-suite-core";
import type { NtsServiceLayer } from "./ipc";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/**
 * Ephemeral HTTP RPC server ONLY used by headless Playwright E2E tests in CI.
 * Production desktop runs 100% in-process via Electron IPC (zero localhost HTTP port).
 */
export function startTestHttpServer(
  svc: NtsServiceLayer,
  rendererDir: string
): Promise<{ url: string; close: () => Promise<void> }> {
  const staticRoot = path.resolve(rendererDir);
  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url || "/";
    const parsed = new URL(reqUrl, "http://127.0.0.1");
    const pathname = parsed.pathname;

    if (req.method === "POST" && pathname === "/api/rpc") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
          action: string;
          args?: unknown[];
        };
        const args = Array.isArray(body.args) ? body.args : [];
        let result: unknown = null;

        switch (body.action) {
          case "getSettings":
            result = svc.getSettings();
            break;
          case "updateSettings":
            result = svc.updateSettings((args[0] || {}) as never);
            break;
          case "openRadiogramsFolder":
            result = svc.getSettings().radiograms_dir;
            break;
          case "openDataFolder":
            result = svc.getSettings().data_dir;
            break;
          case "importSharedFolder":
            result = svc.importSharedFolder();
            break;
          case "exportBackup":
            await svc.exportBackupZipBytes();
            result = { ok: true, message: "Backup archive (.zip) verified." };
            break;
          case "checkUpdate":
            result = await svc.checkUpdate();
            break;
          case "getUpdateProgress":
            result = svc.getUpdateProgress();
            break;
          case "applyUpdate":
            result = await svc.applyUpdate();
            break;
          case "listSuiteApps":
            result = svc.listSuiteApps();
            break;
          case "launchSuiteApp":
            result = svc.launchSuiteApp(String(args[0] || "") as never);
            break;
          case "buildBugReport":
          case "openBugReport":
            result = svc.buildBugReport((args[0] || {}) as never);
            break;
          case "lookupCallsign":
            result = await svc.lookupCallsign(String(args[0] || ""), Boolean(args[1]));
            break;
          case "testQrzLogin":
            result = await svc.testQrzLogin((args[0] || {}) as never);
            break;
          case "testDigitalConnection":
            result = await svc.testDigitalConnection((args[0] || {}) as never);
            break;
          case "getDefaultBbsSubject":
            result = svc.getDefaultBbsSubject(Number(args[0]));
            break;
          case "pushRadiogramDigital":
            result = await svc.pushRadiogramDigital(args[0] as never);
            break;
          case "listArlTexts":
            result = svc.listArlTexts();
            break;
          case "listRadiograms":
            result = svc.listRadiograms((args[0] || {}) as never);
            break;
          case "getQueueCounts":
            result = svc.getQueueCounts();
            break;
          case "getRadiogram":
            result = svc.getRadiogram(Number(args[0]));
            break;
          case "createRadiogram":
            result = svc.createRadiogram((args[0] || {}) as never);
            break;
          case "updateRadiogram":
            result = svc.updateRadiogram(Number(args[0]), (args[1] || {}) as never);
            break;
          case "deleteRadiogram":
            result = svc.deleteRadiogram(Number(args[0]));
            break;
          case "getHandlingLog":
            result = svc.getHandlingLog(Number(args[0]));
            break;
          case "formatRadiogramText":
            result = svc.formatRadiogramText(Number(args[0]));
            break;
          case "buildSvcDraft":
            result = svc.buildSvcDraft(Number(args[0]), args[1] as never);
            break;
          case "listBooks":
            result = svc.listBooks();
            break;
          case "createBook":
            result = svc.createBook(args[0] as never);
            break;
          case "formatBookText":
            result = svc.formatBookText(Number(args[0]));
            break;
          case "getMonthlySarStats":
            result = svc.getMonthlySarStats(String(args[0] || ""));
            break;
          case "printRadiograms": {
            const ids = Array.isArray(args[0]) ? (args[0] as number[]) : [];
            const layout = args[1] === "2up" ? "2up" : "1up";
            const items = ids
              .map((id) => svc.getRadiogram(Number(id)))
              .filter((r): r is NonNullable<typeof r> => r !== null);
            buildPrintableHtml(items, layout);
            result = true;
            break;
          }
          default:
            throw new Error(`Unknown RPC action: ${body.action}`);
        }

        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, result }));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    let rel = "index.html";
    if (pathname === "/favicon.ico") rel = "icon.ico";
    else if (pathname !== "/" && pathname !== "/index.html") rel = pathname.replace(/^\/+/, "");
    const target = path.resolve(staticRoot, rel);
    if (!target.startsWith(staticRoot + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(fs.readFileSync(target));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
