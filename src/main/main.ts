/**
 * @file src/main/main.ts — Electron main-process lifecycle, single-instance lock, window geometry persistence, and application menu.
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
import { app, BrowserWindow, Menu, session, shell } from "electron";
import {
  SUITE_DESKTOP_CSP,
  appendSuiteDiagnosticLog,
  cleanupUpdateStaging,
  loadSuiteWindowState,
  sanitizeHttpUrl,
  saveSuiteWindowState,
} from "w5cdn-suite-core";
import { TrafficDatabase } from "./db";
import { registerIpcHandlers } from "./ipc";
import { loadConfigFile, resolveSuitePaths } from "./suitePaths";

let mainWindow: BrowserWindow | null = null;
let trafficDb: TrafficDatabase | null = null;
const isSmoke = process.env.NTS_TRAFFIC_SMOKE_TEST === "1";

if (!isSmoke) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
}

if (app.isPackaged && !process.env.NTS_TRAFFIC_DATA_DIR) {
  const initialPaths = resolveSuitePaths(app.getPath("appData"));
  fs.mkdirSync(initialPaths.cacheDir, { recursive: true });
  app.setPath("userData", initialPaths.cacheDir);
}

/**
 * Creates window asynchronously.
 */
async function createWindow(): Promise<void> {
  const isSmoke = process.env.NTS_TRAFFIC_SMOKE_TEST === "1";
  const paths = resolveSuitePaths(app.getPath("appData"));
  fs.mkdirSync(paths.appDataDir, { recursive: true });
  cleanupUpdateStaging(paths.appDataDir);
  fs.mkdirSync(paths.sharedRadiogramsDir, { recursive: true });
  fs.mkdirSync(paths.sharedOutboxDir, { recursive: true });

  process.on("uncaughtException", (err) => {
    appendSuiteDiagnosticLog({
      baseDir: paths.appDataDir,
      level: "ERROR",
      event: "UNCAUGHT_EXCEPTION",
      detail: err,
    });
  });
  process.on("unhandledRejection", (reason) => {
    appendSuiteDiagnosticLog({
      baseDir: paths.appDataDir,
      level: "ERROR",
      event: "UNHANDLED_REJECTION",
      detail: reason,
    });
  });

  // Explicitly deny unexpected hardware/notification permission requests
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [SUITE_DESKTOP_CSP],
      },
    });
  });

  // Load app-local overrides first, then shared W5CDN suite config fallback
  loadConfigFile(path.join(paths.appDataDir, "config.txt"));
  loadConfigFile(path.join(paths.appDataDir, ".env"));
  loadConfigFile(paths.sharedConfigPath);

  trafficDb = await TrafficDatabase.open(paths.dbPath, paths.sharedRadiogramsDir, paths.sharedOutboxDir);
  const storedRg = (trafficDb.getSettings().radiograms_dir || "").trim();
  if (
    storedRg &&
    paths.legacyRadiogramsDirs.some(
      (legacy) => path.resolve(storedRg).toLowerCase() === path.resolve(legacy).toLowerCase()
    )
  ) {
    trafficDb.updateSettings({ radiograms_dir: paths.sharedRadiogramsDir });
  }
  trafficDb.importSharedRadiogramsFromFolder();
  registerIpcHandlers(
    trafficDb,
    () => mainWindow,
    () => app.quit()
  );

  const iconPath = path.join(__dirname, "..", "renderer", process.platform === "win32" ? "icon.ico" : "icon.png");
  const winState = loadSuiteWindowState(paths.appDataDir, { width: 1400, height: 900 });

  mainWindow = new BrowserWindow({
    width: winState.width,
    height: winState.height,
    ...(typeof winState.x === "number" && typeof winState.y === "number" ? { x: winState.x, y: winState.y } : {}),
    minWidth: 1024,
    minHeight: 680,
    show: !isSmoke,
    title: "W5CDN NTS Traffic Manager",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (!isSmoke && winState.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.setMenuBarVisibility(false);

  // Open safe external http/https links in default OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const safe = sanitizeHttpUrl(url);
    if (safe) {
      void shell.openExternal(safe);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) {
      event.preventDefault();
      const safe = sanitizeHttpUrl(url);
      if (safe) {
        void shell.openExternal(safe);
      }
    }
  });

  let boundsSaveTimer: NodeJS.Timeout | null = null;
  const persistWindowBounds = () => {
    if (!mainWindow || isSmoke || mainWindow.isDestroyed()) return;
    const isMaximized = mainWindow.isMaximized();
    const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    saveSuiteWindowState(paths.appDataDir, {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized,
    });
  };
  const schedulePersistWindowBounds = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(persistWindowBounds, 300);
  };
  mainWindow.on("resize", schedulePersistWindowBounds);
  mainWindow.on("move", schedulePersistWindowBounds);
  mainWindow.on("close", () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    persistWindowBounds();
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    appendSuiteDiagnosticLog({
      baseDir: paths.appDataDir,
      level: "ERROR",
      event: "RENDER_PROCESS_GONE",
      detail: details,
    });
  });

  // Enable right-click native OS spellcheck suggestions on editable fields
  mainWindow.webContents.on("context-menu", (_event, params) => {
    const menuItems: Electron.MenuItemConstructorOptions[] = [];
    if (params.misspelledWord && params.dictionarySuggestions.length > 0) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
        menuItems.push({
          label: suggestion,
          click: () => mainWindow?.webContents.replaceMisspelling(suggestion),
        });
      }
      menuItems.push({ type: "separator" });
    }
    if (params.isEditable) {
      menuItems.push(
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { type: "separator" },
        { role: "selectAll" }
      );
    } else if (params.selectionText) {
      menuItems.push({ role: "copy" }, { role: "selectAll" });
    }
    if (menuItems.length > 0) {
      Menu.buildFromTemplate(menuItems).popup();
    }
  });

  await mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  if (isSmoke) {
    const title = await mainWindow.webContents.executeJavaScript("document.title");
    const opCall = await mainWindow.webContents.executeJavaScript(
      "window.ntsApi.getSettings().then(s => s.operator_call)"
    );
    console.log(`ELECTRON_SMOKE_OK title=${title} op=${opCall}`);
    mainWindow.close();
    return;
  }
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on("before-quit", () => {
  if (trafficDb) {
    trafficDb.close();
    trafficDb = null;
  }
});

app.on("window-all-closed", () => {
  if (trafficDb) {
    trafficDb.close();
    trafficDb = null;
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
