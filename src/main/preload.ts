/**
 * @file src/main/preload.ts — Context-isolated Electron preload bridge exposing typed main-process IPC actions to the renderer.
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
import { contextBridge, ipcRenderer } from "electron";
import type {
  BookCreateInput,
  DigitalPushRequest,
  QueueView,
  RadiogramInput,
  SettingsUpdatePatch,
  SvcTemplateKind,
} from "../shared/types";

const ntsApi = {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch: SettingsUpdatePatch) => ipcRenderer.invoke("settings:update", patch),
  pickFolder: (title?: string) => ipcRenderer.invoke("settings:pickFolder", title),
  openRadiogramsFolder: () => ipcRenderer.invoke("settings:openFolder"),
  openDataFolder: () => ipcRenderer.invoke("settings:openDataFolder"),
  importSharedFolder: () => ipcRenderer.invoke("settings:importSharedFolder"),
  exportBackup: () => ipcRenderer.invoke("settings:exportBackup"),
  restoreBackup: () => ipcRenderer.invoke("settings:restoreBackup"),

  checkUpdate: () => ipcRenderer.invoke("update:check"),
  getUpdateProgress: () => ipcRenderer.invoke("update:progress"),
  applyUpdate: () => ipcRenderer.invoke("update:apply"),
  listSuiteApps: () => ipcRenderer.invoke("suite:listApps"),
  launchSuiteApp: (targetAppId: string) => ipcRenderer.invoke("suite:launchApp", targetAppId),
  buildBugReport: (req?: { title?: string; error?: string; context?: string }) =>
    ipcRenderer.invoke("diagnostics:bugReport", req),
  openBugReport: (req?: { title?: string; error?: string; context?: string }) =>
    ipcRenderer.invoke("diagnostics:openBugReport", req),

  lookupCallsign: (callsign: string, refresh?: boolean) =>
    ipcRenderer.invoke("lookup:callsign", callsign, refresh),
  testQrzLogin: (creds?: { user?: string; pass?: string }) => ipcRenderer.invoke("lookup:testQrz", creds),

  testDigitalConnection: (override?: { bpq_pass?: string }) => ipcRenderer.invoke("digital:test", override),
  getDefaultBbsSubject: (id: number) => ipcRenderer.invoke("digital:defaultSubject", id),
  pushRadiogramDigital: (req: DigitalPushRequest) => ipcRenderer.invoke("digital:push", req),

  listArlTexts: () => ipcRenderer.invoke("arl:list"),

  listRadiograms: (opts?: { queue?: QueueView; search?: string; bookId?: number | null }) =>
    ipcRenderer.invoke("rg:list", opts),
  getQueueCounts: () => ipcRenderer.invoke("rg:counts"),
  getRadiogram: (id: number) => ipcRenderer.invoke("rg:get", id),
  createRadiogram: (input: RadiogramInput) => ipcRenderer.invoke("rg:create", input),
  updateRadiogram: (id: number, patch: RadiogramInput) => ipcRenderer.invoke("rg:update", id, patch),
  deleteRadiogram: (id: number) => ipcRenderer.invoke("rg:delete", id),
  getHandlingLog: (id: number) => ipcRenderer.invoke("rg:logs", id),
  formatRadiogramText: (id: number) => ipcRenderer.invoke("rg:formatText", id),
  buildSvcDraft: (id: number, kind: SvcTemplateKind) => ipcRenderer.invoke("rg:buildSvcDraft", id, kind),

  listBooks: () => ipcRenderer.invoke("book:list"),
  createBook: (input: BookCreateInput) => ipcRenderer.invoke("book:create", input),
  formatBookText: (bookId: number) => ipcRenderer.invoke("book:formatText", bookId),

  getMonthlySarStats: (month: string) => ipcRenderer.invoke("stats:sar", month),
  printRadiograms: (ids: number[], layout: "1up" | "2up" = "1up") =>
    ipcRenderer.invoke("print:radiograms", ids, layout),
};

contextBridge.exposeInMainWorld("ntsApi", ntsApi);
