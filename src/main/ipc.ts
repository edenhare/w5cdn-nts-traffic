/**
 * @file src/main/ipc.ts — Electron ipcMain handler registration and service layer for NTS radiograms, books, lookup, digital push, and updates.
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
import { BrowserWindow, dialog, ipcMain, shell } from "electron";
import {
  ARL_TEXTS,
  CallsignLookupClient,
  type SuiteAppDiscoveryResult,
  type SuiteAppId,
  type SuiteDiscoveryOptions,
  type SuiteLaunchResult,
  type UpdateCheckResult,
  type UpdateProgressEvent,
  applyGitUpdate,
  applyStandaloneUpdate,
  buildNtsBbsSubject,
  buildPrintableHtml,
  buildServiceMessageDraft,
  checkForUpdate,
  currentUtcCompact,
  detectInstallMode,
  discoverInstalledSuiteApps,
  formatArrlBookText,
  formatArrlRadiogramText,
  isTrustedDesktopIpcSender,
  launchInstalledSuiteApp,
  pushRadiogramDigital,
  readSharedOperatorCache,
  registerInstalledSuiteApp,
  safeUpdateErrorMessage,
  sanitizeHttpUrl,
  testBpqTelnetConnection,
  writeSharedOperatorCache,
} from "w5cdn-suite-core";
import type {
  BookCreateInput,
  CallsignLookupResult,
  DigitalPushRequest,
  QueueView,
  RadiogramInput,
  SettingsUpdatePatch,
  SvcTemplateKind,
} from "../shared/types";
import { buildGitHubBugReport } from "./bugReport";
import { APP_NAME, APP_VERSION, type TrafficDatabase, UPDATE_REPO } from "./db";

/**
 * Data contract and TypeScript shape for NTS service layer.
 */
export interface NtsServiceLayer {
  getSettings: () => ReturnType<TrafficDatabase["getSettings"]>;
  updateSettings: (patch: SettingsUpdatePatch) => ReturnType<TrafficDatabase["updateSettings"]>;
  importSharedFolder: () => { imported: number };
  exportBackupZipBytes: () => Promise<Buffer>;
  restoreBackupFromBuffer: (bytes: Buffer | Uint8Array) => Promise<{ ok: boolean; restored_radiograms: number; message: string }>;
  lookupCallsign: (callsign: string, refresh?: boolean) => Promise<CallsignLookupResult>;
  testQrzLogin: (creds?: { user?: string; pass?: string }) => Promise<{ ok: boolean; message: string }>;
  testDigitalConnection: (override?: { bpq_pass?: string }) => Promise<{ ok: boolean; message: string; transcript: string }>;
  getDefaultBbsSubject: (id: number) => string;
  pushRadiogramDigital: (req: DigitalPushRequest) => Promise<Awaited<ReturnType<typeof pushRadiogramDigital>>>;
  listArlTexts: () => typeof ARL_TEXTS;
  listRadiograms: (opts?: { queue?: QueueView; search?: string; bookId?: number | null }) => ReturnType<TrafficDatabase["listRadiograms"]>;
  getQueueCounts: () => ReturnType<TrafficDatabase["getQueueCounts"]>;
  getRadiogram: (id: number) => ReturnType<TrafficDatabase["getRadiogram"]>;
  createRadiogram: (input: RadiogramInput) => ReturnType<TrafficDatabase["createRadiogram"]>;
  updateRadiogram: (id: number, patch: RadiogramInput) => ReturnType<TrafficDatabase["updateRadiogram"]>;
  deleteRadiogram: (id: number) => ReturnType<TrafficDatabase["deleteRadiogram"]>;
  getHandlingLog: (id: number) => ReturnType<TrafficDatabase["getHandlingLog"]>;
  formatRadiogramText: (id: number) => string;
  buildSvcDraft: (id: number, kind: SvcTemplateKind) => RadiogramInput;
  listBooks: () => ReturnType<TrafficDatabase["listBooks"]>;
  createBook: (input: BookCreateInput) => ReturnType<TrafficDatabase["createBook"]>;
  formatBookText: (bookId: number) => string;
  getMonthlySarStats: (month: string) => ReturnType<TrafficDatabase["getMonthlySarStats"]>;
  checkUpdate: () => Promise<UpdateCheckResult>;
  getUpdateProgress: () => UpdateProgressEvent;
  applyUpdate: () => Promise<{ ok: boolean; message: string; [key: string]: unknown }>;
  listSuiteApps: () => SuiteAppDiscoveryResult;
  launchSuiteApp: (targetAppId: SuiteAppId) => SuiteLaunchResult;
  setSuiteDiscoveryOptions: (patch: Partial<SuiteDiscoveryOptions>) => void;
  buildBugReport: (opts?: { title?: string; error?: string; context?: string }) => {
    ok: true;
    repo: string;
    url: string;
    markdown: string;
  };
}

export function createNtsServiceLayer(
  db: TrafficDatabase,
  opts?: {
    fetchImpl?: typeof fetch;
    offlineOnly?: boolean;
    onRestartRequested?: () => void;
    suiteDiscoveryOptions?: Partial<SuiteDiscoveryOptions>;
  }
): NtsServiceLayer {
  const lookupClient = new CallsignLookupClient(`W5CDN-NTSTraffic/${APP_VERSION}`);
  const fetchImpl = opts?.fetchImpl ?? fetch;
  let lastUpdateProgress: UpdateProgressEvent = {
    stage: "idle",
    percent: null,
    downloaded_bytes: 0,
    total_bytes: 0,
    message: "",
  };
  const projectRoot = path.resolve(__dirname, "..", "..");
  const sharedDir = path.dirname(db.getSettings().radiograms_dir);
  let suiteDiscoveryOpts: SuiteDiscoveryOptions = {
    currentAppId: "NTS",
    sharedDir,
    workspaceParentDir: path.dirname(projectRoot),
    ...opts?.suiteDiscoveryOptions,
  };

  registerInstalledSuiteApp({
    sharedDir,
    appId: "NTS",
    mode: detectInstallMode() === "standalone" ? "packaged" : "source",
    launchPath: detectInstallMode() === "standalone" ? process.execPath : projectRoot,
    version: APP_VERSION,
  });

  return {
    getSettings: () => db.getSettings(),
    updateSettings: (patch: SettingsUpdatePatch) => {
      if (patch.qrz_user !== undefined || patch.qrz_pass !== undefined || patch.clear_qrz_pass) {
        lookupClient.resetSession();
      }
      const next = db.updateSettings(patch);
      if (patch.radiograms_dir !== undefined) {
        db.importSharedRadiogramsFromFolder(next.radiograms_dir);
      }
      return next;
    },
    importSharedFolder: () => db.importSharedRadiogramsFromFolder(),
    exportBackupZipBytes: () => db.exportBackupZipBytes(),
    restoreBackupFromBuffer: async (bytes) => {
      const res = await db.restoreBackupFromBuffer(bytes);
      lookupClient.resetSession();
      return res;
    },
    lookupCallsign: async (callsign: string, refresh = false) => {
      const clean = (callsign || "").trim().toUpperCase();
      const s = db.getSettings();
      if (!refresh) {
        const cached = db.getCachedOperator(clean);
        if (db.isOperatorCacheFresh(cached) && cached && (cached.name || cached.city_state_zip)) {
          return {
            found: true,
            source: "cache",
            callsign: cached.callsign,
            name: cached.name,
            address: cached.address,
            city: "",
            state: "",
            zip: "",
            city_state_zip: cached.city_state_zip,
            county: "",
            qth: cached.qth,
            grid: cached.grid,
            lat: null,
            lon: null,
            country: "",
            license_class: "",
            email: cached.email,
            from_cache: true,
          };
        }
        const operatorCacheDir = path.dirname(s.radiograms_dir || db.baseDir);
        const sharedCached = readSharedOperatorCache(operatorCacheDir, clean, s.lookup_cache_ttl_days || 30);
        if (sharedCached) {
          db.cacheOperatorLookup(sharedCached);
          return sharedCached;
        }
      }
      const res = await lookupClient.lookup(clean, s.qrz_user, db.getSecret("qrz_pass"), fetchImpl);
      if (res.found) {
        db.cacheOperatorLookup(res);
        writeSharedOperatorCache(path.dirname(s.radiograms_dir || db.baseDir), res, {
          ttlDays: s.lookup_cache_ttl_days || 30,
        });
      }
      return res;
    },
    testQrzLogin: async (creds?: { user?: string; pass?: string }) => {
      const s = db.getSettings();
      const savedPass = db.getSecret("qrz_pass");
      const user = creds?.user !== undefined ? creds.user.trim() : s.qrz_user;
      const pass = creds?.pass ? creds.pass : savedPass;
      const result = await lookupClient.testQrzLogin(user, pass, fetchImpl);
      const usingSaved = user.toUpperCase() === s.qrz_user.toUpperCase() && pass === savedPass && Boolean(s.qrz_user && savedPass);
      if (usingSaved || (!creds?.user && !creds?.pass)) {
        db.setQrzVerified(result.ok);
      }
      return { ...result, qrz_verified: result.ok, qrz_status: result.ok ? "verified" : "invalid" };
    },
    testDigitalConnection: async (override?: { bpq_pass?: string }) => {
      const s = db.getSettings();
      if (s.digital.method === "outbox") {
        const target = s.digital.outbox_dir || "outbox";
        fs.mkdirSync(target, { recursive: true });
        return { ok: true, message: `Outbox folder ready: ${target}`, transcript: "" };
      }
      if (s.digital.method === "pat") {
        const safePatUrl = sanitizeHttpUrl(s.digital.pat_url, "http");
        if (!safePatUrl) {
          return { ok: false, message: "Enter a valid HTTP/HTTPS Pat Web UI URL first.", transcript: "" };
        }
        try {
          const resp = await fetchImpl(safePatUrl);
          return {
            ok: resp.ok,
            message: resp.ok ? `Pat Web UI reachable (${resp.status}).` : `Pat Web UI returned HTTP ${resp.status}.`,
            transcript: "",
          };
        } catch (err) {
          return {
            ok: false,
            message: `Could not reach Pat Web UI: ${err instanceof Error ? err.message : String(err)}`,
            transcript: "",
          };
        }
      }
      const pass = override?.bpq_pass ? override.bpq_pass : db.getSecret("dig_bpq_pass");
      return testBpqTelnetConnection(s.digital, pass);
    },
    getDefaultBbsSubject: (id: number) => {
      const rg = db.getRadiogram(id);
      if (!rg) throw new Error(`Radiogram #${id} not found`);
      return buildNtsBbsSubject(rg);
    },
    pushRadiogramDigital: async (req: DigitalPushRequest) => {
      const rg = db.getRadiogram(req.radiogram_id);
      if (!rg) throw new Error(`Radiogram #${req.radiogram_id} not found`);
      const s = db.getSettings();
      const pass = db.getSecret("dig_bpq_pass");
      const result = await pushRadiogramDigital(rg, req, s.digital, pass);
      if (result.ok) {
        db.updateRadiogram(rg.id, {
          status: "RELAYED",
          sent_to: req.to_address.trim().toUpperCase(),
          sent_at: currentUtcCompact(),
          sent_mode: req.mode.toUpperCase(),
        });
      }
      return { ...result };
    },
    listArlTexts: () => ARL_TEXTS,
    listRadiograms: (optsArg) => db.listRadiograms(optsArg?.queue || "all", optsArg?.search || "", optsArg?.bookId ?? null),
    getQueueCounts: () => db.getQueueCounts(),
    getRadiogram: (id: number) => db.getRadiogram(id),
    createRadiogram: (input: RadiogramInput) => db.createRadiogram(input),
    updateRadiogram: (id: number, patch: RadiogramInput) => db.updateRadiogram(id, patch),
    deleteRadiogram: (id: number) => db.deleteRadiogram(id),
    getHandlingLog: (id: number) => db.getHandlingLog(id),
    formatRadiogramText: (id: number) => {
      const rg = db.getRadiogram(id);
      if (!rg) throw new Error(`Radiogram #${id} not found`);
      return formatArrlRadiogramText(rg);
    },
    buildSvcDraft: (id: number, kind: SvcTemplateKind) => {
      const rg = db.getRadiogram(id);
      if (!rg) throw new Error(`Radiogram #${id} not found`);
      const s = db.getSettings();
      return buildServiceMessageDraft(rg, kind, s.operator_call, s.operator_qth);
    },
    listBooks: () => db.listBooks(),
    createBook: (input: BookCreateInput) => db.createBook(input),
    formatBookText: (bookId: number) => {
      const book = db.listBooks().find((b) => b.id === bookId);
      if (!book) throw new Error(`Book #${bookId} not found`);
      return formatArrlBookText(book.title, db.getBookMembers(bookId));
    },
    getMonthlySarStats: (month: string) => db.getMonthlySarStats(month),
    checkUpdate: () =>
      checkForUpdate({
        currentVersion: APP_VERSION,
        repo: UPDATE_REPO,
        appName: APP_NAME,
        offlineOnly: opts?.offlineOnly,
        fetchFn: fetchImpl,
      }),
    getUpdateProgress: () => lastUpdateProgress,
    applyUpdate: async () => {
      lastUpdateProgress = {
        stage: "checking",
        percent: 0,
        downloaded_bytes: 0,
        total_bytes: 0,
        message: "Checking latest GitHub Release...",
      };
      try {
        const status = await checkForUpdate({
          currentVersion: APP_VERSION,
          repo: UPDATE_REPO,
          appName: APP_NAME,
          offlineOnly: opts?.offlineOnly,
          fetchFn: fetchImpl,
        });
        if (!status.update_available) {
          lastUpdateProgress = {
            stage: "idle",
            percent: null,
            downloaded_bytes: 0,
            total_bytes: 0,
            message: status.message || "",
          };
          return { ok: false, message: status.message || `${APP_NAME} is already up to date.` };
        }
        const mode = detectInstallMode();
        if (status.asset_url && status.checksum_url && (mode === "standalone" || mode !== "git")) {
          const res = await applyStandaloneUpdate({
            baseDir: db.baseDir,
            currentVersion: APP_VERSION,
            appName: APP_NAME,
            assetName: status.asset_name,
            assetUrl: status.asset_url,
            checksumUrl: status.checksum_url,
            fetchFn: fetchImpl,
            createPreUpdateBackupFn: () => db.createPreUpdateBackup(),
            onProgress: (ev) => {
              lastUpdateProgress = ev;
            },
            onRestartRequested: opts?.onRestartRequested,
          });
          return { ...res, ok: Boolean(res.ok), message: String(res.message || "") };
        }
        if (mode === "git") {
          lastUpdateProgress = {
            stage: "installing",
            percent: null,
            downloaded_bytes: 0,
            total_bytes: 0,
            message: "Updating Git checkout...",
          };
          const res = await applyGitUpdate({
            currentVersion: APP_VERSION,
            appName: APP_NAME,
            createPreUpdateBackupFn: () => db.createPreUpdateBackup(),
          });
          return { ...res, ok: Boolean(res.ok), message: String(res.message || "") };
        }
        lastUpdateProgress = {
          stage: "idle",
          percent: null,
          downloaded_bytes: 0,
          total_bytes: 0,
          message: "",
        };
        return {
          ok: false,
          message: "Download the latest installer from the GitHub Releases page.",
        };
      } catch (err) {
        const msg = safeUpdateErrorMessage(err);
        lastUpdateProgress = {
          stage: "error",
          percent: null,
          downloaded_bytes: 0,
          total_bytes: 0,
          message: msg,
        };
        return { ok: false, message: msg };
      }
    },
    listSuiteApps: () => discoverInstalledSuiteApps(suiteDiscoveryOpts),
    launchSuiteApp: (targetAppId: SuiteAppId) => launchInstalledSuiteApp(targetAppId, suiteDiscoveryOpts),
    setSuiteDiscoveryOptions: (patch: Partial<SuiteDiscoveryOptions>) => {
      suiteDiscoveryOpts = { ...suiteDiscoveryOpts, ...patch, currentAppId: "NTS" };
    },
    buildBugReport: (req?: { title?: string; error?: string; context?: string }) =>
      buildGitHubBugReport({
        appName: APP_NAME,
        appVersion: APP_VERSION,
        repo: UPDATE_REPO,
        title: req?.title,
        errorMessage: req?.error,
        context: req?.context,
        logDirs: [db.baseDir],
      }),
  };
}

export function registerIpcHandlers(
  db: TrafficDatabase,
  getMainWindow: () => BrowserWindow | null,
  onRestartRequested?: () => void
): NtsServiceLayer {
  const svc = createNtsServiceLayer(db, { onRestartRequested });
  const assertTrustedSender = (e: Electron.IpcMainInvokeEvent) => {
    const url = e?.senderFrame?.url || e?.sender?.getURL?.() || "";
    if (url && !isTrustedDesktopIpcSender(url)) {
      throw new Error("Untrusted IPC sender origin");
    }
  };

  ipcMain.handle("settings:get", (e) => {
    assertTrustedSender(e);
    return svc.getSettings();
  });
  ipcMain.handle("settings:update", (e, patch: SettingsUpdatePatch) => {
    assertTrustedSender(e);
    return svc.updateSettings(patch);
  });
  ipcMain.handle("settings:pickFolder", async (e, title?: string) => {
    assertTrustedSender(e);
    const win = getMainWindow();
    const opts: Electron.OpenDialogOptions = {
      title: title || "Select Folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });
  ipcMain.handle("settings:openFolder", async () => {
    const { radiograms_dir } = db.getSettings();
    fs.mkdirSync(radiograms_dir, { recursive: true });
    await shell.openPath(radiograms_dir);
    return radiograms_dir;
  });
  ipcMain.handle("settings:openDataFolder", async () => {
    fs.mkdirSync(db.baseDir, { recursive: true });
    await shell.openPath(db.baseDir);
    return db.baseDir;
  });
  ipcMain.handle("settings:importSharedFolder", () => svc.importSharedFolder());
  ipcMain.handle("settings:exportBackup", async () => {
    const win = getMainWindow();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const opts: Electron.SaveDialogOptions = {
      title: "Export NTS Traffic Backup (.zip)",
      defaultPath: `w5cdn_nts_traffic_backup_${dateStamp}.zip`,
      filters: [
        { name: "W5CDN Backup Archive (.zip)", extensions: ["zip"] },
        { name: "SQLite Database Backup (.db)", extensions: ["db"] },
      ],
    };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { ok: false, message: "Backup cancelled." };
    if (res.filePath.toLowerCase().endsWith(".db")) {
      fs.writeFileSync(res.filePath, Buffer.from(db.exportBackupBytes()));
    } else {
      const zipBuf = await svc.exportBackupZipBytes();
      fs.writeFileSync(res.filePath, zipBuf);
    }
    return { ok: true, message: `Backup saved to ${res.filePath}` };
  });
  ipcMain.handle("settings:restoreBackup", async () => {
    const win = getMainWindow();
    const opts: Electron.OpenDialogOptions = {
      title: "Restore NTS Traffic Backup (.zip or .db)",
      properties: ["openFile"],
      filters: [{ name: "W5CDN Backup Archive or SQLite DB", extensions: ["zip", "db"] }],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths.length) return { ok: false, message: "Restore cancelled." };
    try {
      const bytes = fs.readFileSync(res.filePaths[0]);
      return await svc.restoreBackupFromBuffer(bytes);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("update:check", () => svc.checkUpdate());
  ipcMain.handle("update:progress", () => svc.getUpdateProgress());
  ipcMain.handle("update:apply", () => svc.applyUpdate());
  ipcMain.handle("suite:listApps", () => svc.listSuiteApps());
  ipcMain.handle("suite:launchApp", (_e, targetAppId: SuiteAppId) => svc.launchSuiteApp(targetAppId));
  ipcMain.handle("diagnostics:bugReport", (e, req?: { title?: string; error?: string; context?: string }) => {
    assertTrustedSender(e);
    return svc.buildBugReport(req);
  });
  ipcMain.handle("diagnostics:openBugReport", async (e, req?: { title?: string; error?: string; context?: string }) => {
    assertTrustedSender(e);
    const report = svc.buildBugReport(req);
    const safe = sanitizeHttpUrl(report.url);
    if (safe) {
      await shell.openExternal(safe);
    }
    return report;
  });

  ipcMain.handle("lookup:callsign", (_e, callsign: string, refresh?: boolean) =>
    svc.lookupCallsign(callsign, refresh)
  );
  ipcMain.handle("lookup:testQrz", (_e, creds?: { user?: string; pass?: string }) =>
    svc.testQrzLogin(creds)
  );

  ipcMain.handle("digital:test", (_e, override?: { bpq_pass?: string }) =>
    svc.testDigitalConnection(override)
  );
  ipcMain.handle("digital:defaultSubject", (_e, id: number) => svc.getDefaultBbsSubject(id));
  ipcMain.handle("digital:push", (_e, req: DigitalPushRequest) => svc.pushRadiogramDigital(req));

  ipcMain.handle("arl:list", () => svc.listArlTexts());

  ipcMain.handle("rg:list", (_e, opts?: { queue?: QueueView; search?: string; bookId?: number | null }) =>
    svc.listRadiograms(opts)
  );
  ipcMain.handle("rg:counts", () => svc.getQueueCounts());
  ipcMain.handle("rg:get", (_e, id: number) => svc.getRadiogram(id));
  ipcMain.handle("rg:create", (_e, input: RadiogramInput) => svc.createRadiogram(input));
  ipcMain.handle("rg:update", (_e, id: number, patch: RadiogramInput) => svc.updateRadiogram(id, patch));
  ipcMain.handle("rg:delete", (_e, id: number) => svc.deleteRadiogram(id));
  ipcMain.handle("rg:logs", (_e, id: number) => svc.getHandlingLog(id));
  ipcMain.handle("rg:formatText", (_e, id: number) => svc.formatRadiogramText(id));
  ipcMain.handle("rg:buildSvcDraft", (_e, id: number, kind: SvcTemplateKind) => svc.buildSvcDraft(id, kind));

  ipcMain.handle("book:list", () => svc.listBooks());
  ipcMain.handle("book:create", (_e, input: BookCreateInput) => svc.createBook(input));
  ipcMain.handle("book:formatText", (_e, bookId: number) => svc.formatBookText(bookId));

  ipcMain.handle("stats:sar", (_e, month: string) => svc.getMonthlySarStats(month));

  ipcMain.handle("print:radiograms", async (_e, ids: number[], layout: "1up" | "2up" = "1up") => {
    const items = ids
      .map((id) => db.getRadiogram(id))
      .filter((item): item is NonNullable<typeof item> => item !== null);
    if (!items.length) throw new Error("No radiograms selected for printing");

    const html = buildPrintableHtml(items, layout);
    const printWin = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise<boolean>((resolve) => {
      printWin.webContents.print({ silent: false, printBackground: true }, (success) => {
        if (success) {
          for (const item of items) {
            db.addHandlingLog(item.id, "PRINTED", "", layout.toUpperCase());
          }
        }
        printWin.close();
        resolve(success);
      });
    });
  });

  return svc;
}
