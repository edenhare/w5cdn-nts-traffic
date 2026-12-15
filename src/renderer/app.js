/**
 * @file src/renderer/app.js — Cockpit UI renderer controller managing the 5-zone dockable workspace, modals, tables, and live telemetry.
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
/* global window */
function createHttpRpcBridge() {
  const rpc = async (action, ...args) => {
    const resp = await fetch("/api/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `RPC ${action} failed`);
    }
    return data.result;
  };
  return {
    getSettings: () => rpc("getSettings"),
    updateSettings: (patch) => rpc("updateSettings", patch),
    pickFolder: (title) => rpc("pickFolder", title),
    openRadiogramsFolder: () => rpc("openRadiogramsFolder"),
    openDataFolder: () => rpc("openDataFolder"),
    importSharedFolder: () => rpc("importSharedFolder"),
    exportBackup: () => rpc("exportBackup"),
    restoreBackup: () => rpc("restoreBackup"),
    checkUpdate: () => rpc("checkUpdate"),
    getUpdateProgress: () => rpc("getUpdateProgress"),
    applyUpdate: () => rpc("applyUpdate"),
    listSuiteApps: () => rpc("listSuiteApps"),
    launchSuiteApp: (targetAppId) => rpc("launchSuiteApp", targetAppId),
    buildBugReport: (req) => rpc("buildBugReport", req),
    openBugReport: (req) => rpc("openBugReport", req),
    lookupCallsign: (call, refresh) => rpc("lookupCallsign", call, refresh),
    testQrzLogin: (creds) => rpc("testQrzLogin", creds),
    testDigitalConnection: (override) => rpc("testDigitalConnection", override),
    getDefaultBbsSubject: (id) => rpc("getDefaultBbsSubject", id),
    pushRadiogramDigital: (req) => rpc("pushRadiogramDigital", req),
    listArlTexts: () => rpc("listArlTexts"),
    listRadiograms: (opts) => rpc("listRadiograms", opts),
    getQueueCounts: () => rpc("getQueueCounts"),
    getRadiogram: (id) => rpc("getRadiogram", id),
    createRadiogram: (input) => rpc("createRadiogram", input),
    updateRadiogram: (id, patch) => rpc("updateRadiogram", id, patch),
    deleteRadiogram: (id) => rpc("deleteRadiogram", id),
    getHandlingLog: (id) => rpc("getHandlingLog", id),
    formatRadiogramText: (id) => rpc("formatRadiogramText", id),
    buildSvcDraft: (id, kind) => rpc("buildSvcDraft", id, kind),
    listBooks: () => rpc("listBooks"),
    createBook: (input) => rpc("createBook", input),
    formatBookText: (bookId) => rpc("formatBookText", bookId),
    getMonthlySarStats: (month) => rpc("getMonthlySarStats", month),
    printRadiograms: (ids, layout) => rpc("printRadiograms", ids, layout),
  };
}

const api = window.ntsApi || createHttpRpcBridge();
const $ = (id) => document.getElementById(id);

const UI_FONT_STACKS = {
  system: '"Segoe UI", "Ubuntu", "Cantarell", "Noto Sans", system-ui, -apple-system, BlinkMacSystemFont, "Liberation Sans", sans-serif',
  humanist: '"Calibri", "Ubuntu", "Cantarell", "Trebuchet MS", "Liberation Sans", "DejaVu Sans", sans-serif',
  geometric: '"Verdana", "DejaVu Sans", "Liberation Sans", "Tahoma", "Segoe UI", sans-serif',
  serif: '"Georgia", "Liberation Serif", "DejaVu Serif", "Cambria", "Times New Roman", serif',
  mono: '"Cascadia Mono", "JetBrains Mono", "Ubuntu Mono", "Liberation Mono", "DejaVu Sans Mono", "Consolas", monospace',
};

const MONO_FONT_STACKS = {
  cascadia: '"Cascadia Mono", "JetBrains Mono", "Ubuntu Mono", "DejaVu Sans Mono", "Consolas", monospace',
  consolas: '"Consolas", "Liberation Mono", "DejaVu Sans Mono", "Lucida Console", monospace',
  courier: '"Courier New", "Liberation Mono", "DejaVu Sans Mono", Courier, monospace',
};

const DEFAULT_PANEL_LAYOUT = {
  queues: { visible: true, position: "left" },
  detail: { visible: true, position: "right" },
  vfo: { visible: true },
  footer: { visible: true },
};

const QUEUE_LABELS = {
  needs_action: "NEEDS ACTION",
  ready_relay: "READY FOR RELAY",
  followup: "FOLLOW-UP (HX)",
  archive: "ARCHIVE (DONE)",
  all: "ALL MESSAGES",
};

const state = {
  settings: null,
  draftTheme: "shack-dark",
  panelLayout: JSON.parse(JSON.stringify(DEFAULT_PANEL_LAYOUT)),
  queue: "needs_action",
  bookFilter: null,
  search: "",
  radiograms: [],
  books: [],
  counts: { needs_action: 0, ready_relay: 0, followup: 0, archive: 0, all: 0 },
  selectedId: null,
  checkedIds: new Set(),
  updateStatus: null,
};

const ARL_NUM_WORDS = new Set([
  "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN",
  "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN",
  "EIGHTEEN", "NINETEEN", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY",
]);

/**
 * Escapes special HTML characters (`&`, `<`, `>`, `"`) for safe DOM interpolation.
 * @param raw — raw input parameter.
 */
function escHtml(raw) {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Handles now UTC compact.
 */
function nowUtcCompact() {
  const d = new Date();
  return `${String(d.getUTCHours()).padStart(2, "0")}${String(d.getUTCMinutes()).padStart(2, "0")}Z`;
}

/**
 * Handles now UTC date short.
 */
function nowUtcDateShort() {
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const d = new Date();
  return `${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Computes check local.
 * @param text — text input parameter.
 */
function computeCheckLocal(text) {
  const tokens = (text || "").trim().split(/\s+/).filter(Boolean);
  const upper = tokens.map((t) => t.toUpperCase());
  const isArl = upper.some(
    (tok, i) => tok === "ARL" && i + 1 < upper.length && (ARL_NUM_WORDS.has(upper[i + 1]) || /^\d+$/.test(upper[i + 1]))
  );
  return { count: tokens.length, label: isArl && tokens.length ? `ARL ${tokens.length}` : String(tokens.length) };
}

/**
 * Applys appearance.
 * @param s — s input parameter.
 */
function applyAppearance(s) {
  const root = document.documentElement;
  root.dataset.theme = s.theme || "shack-dark";
  root.style.setProperty("--font-sans", UI_FONT_STACKS[s.ui_font] || UI_FONT_STACKS.system);
  root.style.setProperty("--font-mono", MONO_FONT_STACKS[s.mono_font] || MONO_FONT_STACKS.cascadia);
  root.style.setProperty("--font-size", `${s.font_size || 14}px`);
  root.style.setProperty("--callsign-size", `${s.callsign_size || 15}px`);
}

let lastErrorDialogState = { title: "Error", message: "", context: "" };

/**
 * Displays a persistent error dialog requiring user acknowledgement, with Copy and GitHub Bug Report actions.
 */
function showErrorDialog(title, message, context = "") {
  const cleanMsg = String(message ?? "An unexpected error occurred.").trim();
  lastErrorDialogState = {
    title: String(title || "Error"),
    message: cleanMsg,
    context: String(context || ""),
  };
  if ($("errorAlertTitle")) $("errorAlertTitle").textContent = lastErrorDialogState.title;
  if ($("errorAlertMessage")) $("errorAlertMessage").textContent = cleanMsg;
  if ($("btnErrorCopy")) $("btnErrorCopy").textContent = "Copy Error";
  $("errorAlertBackdrop")?.classList.remove("hidden");
  $("btnErrorDismiss")?.focus();
}

function dismissErrorDialog() {
  $("errorAlertBackdrop")?.classList.add("hidden");
}

async function openGitHubBugReport(opts = {}) {
  try {
    if (typeof api.openBugReport === "function") {
      const res = await api.openBugReport({
        title: opts.title || "",
        error: opts.error || "",
        context: opts.context || "",
      });
      if (!window.ntsApi && res?.url) {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
      return res;
    }
  } catch {
    window.open("https://github.com/edenhare/w5cdn-nts-traffic/issues/new", "_blank", "noopener,noreferrer");
  }
  return null;
}

let toastTimer = null;
/**
 * Shows toast. Errors open the persistent error acknowledgement dialog instead of auto-dismissing.
 * @param msg — msg input parameter.
 * @param type — "info" or "error".
 */
function showToast(msg, type = "info") {
  if (type === "error") {
    showErrorDialog("Error", msg);
    return;
  }
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
}

/**
 * Updates clock.
 */
function updateClock() {
  const d = new Date();
  $("utcClock").textContent = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}Z`;
  $("clockDate").textContent = nowUtcDateShort();
  $("clockLocal").textContent = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

/**
 * Applys panel layout.
 * @param layoutInput — layout input input parameter.
 */
function applyPanelLayout(layoutInput) {
  const layout = {
    queues: { ...DEFAULT_PANEL_LAYOUT.queues, ...(layoutInput?.queues || {}) },
    detail: { ...DEFAULT_PANEL_LAYOUT.detail, ...(layoutInput?.detail || {}) },
    vfo: { ...DEFAULT_PANEL_LAYOUT.vfo, ...(layoutInput?.vfo || {}) },
    footer: { ...DEFAULT_PANEL_LAYOUT.footer, ...(layoutInput?.footer || {}) },
  };
  state.panelLayout = layout;

  const zones = {
    left: $("dockLeft"),
    right: $("dockRight"),
    top: $("dockTop"),
    bottom: $("dockBottom"),
  };

  const panelMap = {
    queues: $("panelQueues"),
    detail: $("detailPane"),
  };

  for (const [id, panelEl] of Object.entries(panelMap)) {
    const cfg = layout[id];
    const targetZone = zones[cfg.position] || zones.left;
    if (panelEl.parentElement !== targetZone) {
      targetZone.appendChild(panelEl);
    }
    panelEl.classList.toggle("hidden", !cfg.visible);
  }

  const resizers = {
    left: $("resizerLeft"),
    right: $("resizerRight"),
    top: $("resizerTop"),
    bottom: $("resizerBottom"),
  };

  for (const [zoneKey, zoneEl] of Object.entries(zones)) {
    const hasVisibleChild = [...zoneEl.children].some((ch) => !ch.classList.contains("hidden"));
    zoneEl.classList.toggle("hidden", !hasVisibleChild);
    if (resizers[zoneKey]) {
      resizers[zoneKey].classList.toggle("hidden", !hasVisibleChild);
    }
  }

  $("vfoCluster").classList.toggle("hidden", !layout.vfo.visible);
  $("shortcutFooter").classList.toggle("hidden", !layout.footer.visible);

  $("btnRailToggleQueues").classList.remove("active");
  $("btnRailToggleDetail").classList.remove("active");
  $("btnRailToggleQueues").setAttribute("aria-pressed", String(Boolean(layout.queues.visible)));
  $("btnRailToggleDetail").setAttribute("aria-pressed", String(Boolean(layout.detail.visible)));

  document.querySelectorAll("[data-panel-vis]").forEach((chk) => {
    const key = chk.dataset.panelVis;
    if (layout[key]) chk.checked = Boolean(layout[key].visible);
  });

  document.querySelectorAll("[data-set-panel-pos]").forEach((btn) => {
    const [pId, pos] = btn.dataset.setPanelPos.split(":");
    btn.classList.toggle("active", layout[pId]?.position === pos);
  });

  document.querySelectorAll("[data-panel-dock]").forEach((btn) => {
    const [pId, pos] = btn.dataset.panelDock.split(":");
    btn.classList.toggle("active", layout[pId]?.position === pos);
  });
}

/**
 * Handles persist panel layout asynchronously.
 */
async function persistPanelLayout() {
  state.settings = await api.updateSettings({ panel_layout: state.panelLayout });
}

const SUITE_RAIL_ORDER = ["RadioPlanner", "Net-Logger"];
const SUITE_RAIL_META = {
  RadioPlanner: {
    label: "Planner",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4l-6 2v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/></svg>',
  },
  "Net-Logger": {
    label: "Logger",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
  },
  NTS: {
    label: "NTS",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/></svg>',
  },
};

/**
 * Refreshes the left-rail sibling tools launcher asynchronously.
 */
async function refreshSuiteAppSwitcher() {
  const switcher = $("suiteAppSwitcher");
  if (!switcher || typeof api.listSuiteApps !== "function") return;
  try {
    const res = await api.listSuiteApps();
    const otherApps = Array.isArray(res?.otherApps) ? res.otherApps : [];
    if (!res?.visible || otherApps.length === 0) {
      switcher.classList.add("hidden");
      switcher.innerHTML = "";
      return;
    }
    const orderedApps = [...otherApps].sort((a, b) => {
      const ia = SUITE_RAIL_ORDER.indexOf(a.id);
      const ib = SUITE_RAIL_ORDER.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    switcher.classList.remove("hidden");
    switcher.innerHTML = orderedApps
      .map((app) => {
        const meta = SUITE_RAIL_META[app.id] || {
          label: app.shortLabel || app.id,
          icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M10 14L19 5M19 13v6H5V5h6"/></svg>',
        };
        return `<button type="button" class="rail-btn rail-suite-btn" data-suite-launch="${escHtml(app.id)}" title="Launch ${escHtml(app.name)}">${meta.icon}<span class="rail-label">${escHtml(meta.label)}</span><span class="rail-suite-ext" aria-hidden="true">↗</span></button>`;
      })
      .join("");
    switcher.querySelectorAll("[data-suite-launch]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const targetId = btn.dataset.suiteLaunch;
        try {
          const launchRes = await api.launchSuiteApp(targetId);
          showToast(launchRes?.detail || `Launching ${targetId}`);
        } catch (err) {
          showToast(err?.message || `Failed to launch ${targetId}`);
        }
      });
    });
  } catch {
    switcher.classList.add("hidden");
    switcher.innerHTML = "";
  }
}

/**
 * Inits dock resizers.
 */
function initDockResizers() {
  const stage = $("dockStage");
  if (!stage) return;
  document.querySelectorAll(".dock-resizer").forEach((resizer) => {
    resizer.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const zone = resizer.dataset.resizeZone;
      const startX = e.clientX;
      const startY = e.clientY;
      const leftW = $("dockLeft")?.getBoundingClientRect().width || 245;
      const rightW = $("dockRight")?.getBoundingClientRect().width || 430;
      const topH = $("dockTop")?.getBoundingClientRect().height || 230;
      const bottomH = $("dockBottom")?.getBoundingClientRect().height || 230;
      resizer.classList.add("dragging");

      const onMove = (ev) => {
        if (zone === "left") {
          const next = Math.max(180, Math.min(540, Math.round(leftW + (ev.clientX - startX))));
          document.documentElement.style.setProperty("--dock-left-w", `${next}px`);
        } else if (zone === "right") {
          const next = Math.max(240, Math.min(680, Math.round(rightW - (ev.clientX - startX))));
          document.documentElement.style.setProperty("--dock-right-w", `${next}px`);
        } else if (zone === "top") {
          const next = Math.max(130, Math.min(440, Math.round(topH + (ev.clientY - startY))));
          document.documentElement.style.setProperty("--dock-top-h", `${next}px`);
        } else if (zone === "bottom") {
          const next = Math.max(130, Math.min(440, Math.round(bottomH - (ev.clientY - startY))));
          document.documentElement.style.setProperty("--dock-bottom-h", `${next}px`);
        }
      };

      const onUp = () => {
        resizer.classList.remove("dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  });

  document.querySelectorAll("[data-panel-collapse]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pId = btn.dataset.panelCollapse;
      const panelEl = pId === "queues" ? $("panelQueues") : $("detailPane");
      if (!panelEl) return;
      const collapsed = panelEl.classList.toggle("pane-collapsed");
      btn.textContent = collapsed ? "▸" : "▾";
    });
  });
}

/**
 * Updates topbar telemetry.
 */
function updateTopbarTelemetry() {
  const s = state.settings;
  if (!s) return;
  $("appVersionPill").textContent = `v${s.app_version || "0.1.0"}`;
  $("updateVersionPill").textContent = `v${s.app_version || "0.1.0"}`;
  const lookupPill = $("lookupSourcePill");
  const needsQrzConfig = !s.qrz_configured || s.qrz_status === "invalid";
  if (needsQrzConfig) {
    lookupPill.textContent = "Configuration Required";
    lookupPill.classList.add("config-required");
    lookupPill.classList.remove("hidden");
  } else {
    lookupPill.classList.add("hidden");
    lookupPill.classList.remove("config-required");
  }
  $("dataDirPath").textContent = s.data_dir || s.radiograms_dir || "--";
  $("footerSyncInfo").textContent = `Shared Folder: ${s.radiograms_dir || "W5CDN/shared/radiograms"}`;

  $("vfoQueueName").textContent = state.bookFilter
    ? `BOOK #${state.bookFilter}`
    : QUEUE_LABELS[state.queue] || "TRAFFIC QUEUE";
  $("vfoActiveCount").textContent = `${state.counts.needs_action} PENDING`;
  $("vfoTotalCount").textContent = `${state.counts.all} TOTAL`;
  $("vfoNextNr").textContent = `NEXT NR ${s.next_msg_number || 1}`;

  const beacon = $("vfoBeacon");
  if (state.counts.followup > 0) {
    beacon.textContent = `● ${state.counts.followup} FOLLOW-UP DUE`;
    beacon.classList.add("warn");
  } else if (state.counts.needs_action > 0) {
    beacon.textContent = `● ${state.counts.needs_action} IN QUEUE`;
    beacon.classList.remove("warn");
  } else {
    beacon.textContent = "● ALL CLEAR";
    beacon.classList.remove("warn");
  }

  $("railPendingBadge").textContent = String(state.counts.needs_action);
  $("railBookBadge").textContent = String(state.books.length);
}

/**
 * Handles alert badges for.
 * @param rg — rg input parameter.
 */
function alertBadgesFor(rg) {
  const badges = [];
  if (rg.svc_required && !rg.svc_sent_at && rg.status !== "CANCELLED") {
    badges.push(`<span class="badge badge-alert" title="HXC/HXD requires SVC reply">SVC DUE</span>`);
  }
  if (rg.hxb_expires_at && (rg.status === "LISTED" || rg.status === "ASSIGNED")) {
    const minsLeft = Math.round((Date.parse(rg.hxb_expires_at) - Date.now()) / 60000);
    const lbl = minsLeft <= 0 ? "HXB EXPIRED" : minsLeft < 120 ? `HXB ${minsLeft}m` : `HXB ${Math.round(minsLeft / 60)}h`;
    badges.push(`<span class="badge badge-alert" title="Expires ${escHtml(rg.hxb_expires_at)}">${lbl}</span>`);
  }
  return badges.join(" ");
}

/**
 * Syncs digital buttons visibility.
 */
function syncDigitalButtonsVisibility() {
  const d = state.settings?.digital || {};
  $("btnPushPacket").classList.toggle("hidden", !d.packet_enabled);
  $("btnPushWinlink").classList.toggle("hidden", !d.winlink_enabled);
}

/**
 * Refreshs all asynchronously.
 */
async function refreshAll() {
  const [counts, rgs, books, settings] = await Promise.all([
    api.getQueueCounts(),
    api.listRadiograms({ queue: state.queue, search: state.search, bookId: state.bookFilter }),
    api.listBooks(),
    api.getSettings(),
  ]);
  state.settings = settings;
  state.counts = counts;
  $("cntNeedsAction").textContent = String(counts.needs_action);
  $("cntReadyRelay").textContent = String(counts.ready_relay);
  $("cntFollowup").textContent = String(counts.followup);
  $("cntArchive").textContent = String(counts.archive);
  $("cntAll").textContent = String(counts.all);

  state.radiograms = rgs;
  state.books = books;
  updateTopbarTelemetry();
  syncDigitalButtonsVisibility();
  renderBooks();
  renderTable();
  if (state.selectedId) {
    const stillExists = await api.getRadiogram(state.selectedId);
    if (stillExists) {
      await renderDetail(stillExists);
    } else {
      state.selectedId = null;
      $("detailContent").classList.add("hidden");
      $("emptyDetail").classList.remove("hidden");
    }
  }
}

/**
 * Renders books.
 */
function renderBooks() {
  const box = $("booksList");
  if (!state.books.length) {
    box.innerHTML = `<div class="muted-small">No book messages yet.</div>`;
    return;
  }
  box.innerHTML = state.books
    .map(
      (b) => `
      <div class="book-card ${state.bookFilter === b.id ? "active" : ""}" data-book-id="${b.id}">
        <div class="book-card-title">${escHtml(b.title)}</div>
        <div class="muted-small">${b.member_count} msgs • ${b.delivered_count} dlvd • ${b.relayed_count} rly</div>
        <button type="button" class="btn btn-xs" style="margin-top:5px;" data-copy-book="${b.id}">Copy Book Text</button>
      </div>`
    )
    .join("");
}

/**
 * Renders table.
 */
function renderTable() {
  const tbody = $("rgTbody");
  if (!state.radiograms.length) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:28px; color:var(--muted);">No radiograms in this queue.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.radiograms
    .map((rg) => {
      const checked = state.checkedIds.has(rg.id) ? "checked" : "";
      const sel = state.selectedId === rg.id ? "selected" : "";
      const dest = [rg.to_name, rg.to_callsign, rg.to_city_state_zip].filter(Boolean).join(" • ");
      return `
        <tr data-rg-id="${rg.id}" class="${sel}">
          <td><input type="checkbox" data-chk-id="${rg.id}" ${checked} /></td>
          <td class="mono"><strong>${escHtml(rg.msg_number)}</strong></td>
          <td><span class="badge badge-prec-${escHtml(rg.precedence)}">${escHtml(rg.precedence)}</span></td>
          <td class="mono">${escHtml(rg.hx)}</td>
          <td class="call-text">${escHtml(rg.station_of_origin)}</td>
          <td class="mono">${escHtml(rg.check_text)}</td>
          <td>${escHtml(dest || "—")}</td>
          <td><span class="badge badge-status-${escHtml(rg.status)}">${escHtml(rg.status)}</span></td>
          <td>${alertBadgesFor(rg)}</td>
        </tr>`;
    })
    .join("");
}

/**
 * Renders detail asynchronously.
 * @param rg — rg input parameter.
 */
async function renderDetail(rg) {
  state.selectedId = rg.id;
  $("emptyDetail").classList.add("hidden");
  $("detailContent").classList.remove("hidden");
  $("detailTitle").textContent = `NR ${rg.msg_number} (${rg.precedence}) — ${rg.to_name || rg.to_callsign || "No Addressee"}`;
  $("detailMeta").textContent = `Origin: ${rg.station_of_origin} (${rg.place_of_origin || "N/A"}) • Check: ${rg.check_text} • Status: ${rg.status}${rg.net_name ? ` • Net: ${rg.net_name}` : ""}`;
  syncDigitalButtonsVisibility();

  const alerts = [];
  if (rg.svc_required && !rg.svc_sent_at && rg.status !== "CANCELLED") {
    alerts.push(`HX (${rg.hx}) requires a Service Message (SVC) back to ${rg.station_of_origin}.`);
  }
  if (rg.hxb_expires_at && (rg.status === "LISTED" || rg.status === "ASSIGNED")) {
    alerts.push(`HXB deadline: ${rg.hxb_expires_at}`);
  }
  const banner = $("detailAlertBanner");
  banner.textContent = alerts.join("  |  ");
  banner.classList.toggle("hidden", alerts.length === 0);

  const [formatted, logs] = await Promise.all([api.formatRadiogramText(rg.id), api.getHandlingLog(rg.id)]);
  $("detailPreview").textContent = formatted;
  $("detailLogs").innerHTML = logs
    .map(
      (l) => `
      <div class="log-row">
        <span><strong>${escHtml(l.action)}</strong> ${escHtml(l.counterparty)} ${escHtml(l.mode)}</span>
        <span class="mono muted-small">${escHtml(l.timestamp_utc)}</span>
      </div>`
    )
    .join("");
}

/**
 * Updates composer check.
 */
function updateComposerCheck() {
  const { count, label } = computeCheckLocal($("rgMessageText").value);
  $("rgCheckBadge").textContent = label;
  $("rgWordAdvisory").classList.toggle("hidden", count <= 25);
}

function getOperatorCallUpper() {
  return (state.settings?.operator_call || "W5CDN").trim().toUpperCase();
}

/**
 * Opens rg modal.
 * @param rg — rg input parameter.
 */
function openRgModal(rg = null) {
  const isEdit = Boolean(rg && rg.id);
  const s = state.settings;
  const opCall = getOperatorCallUpper();
  const initialOrigin = rg ? (rg.station_of_origin || "").trim().toUpperCase() : opCall;
  let initialDirection = rg?.direction || "ORIGINATED";
  if (!rg) {
    initialDirection = "ORIGINATED";
  } else if (!rg.direction) {
    initialDirection = initialOrigin && initialOrigin !== opCall ? "INBOUND" : "ORIGINATED";
  }
  const resolvedOrigin =
    initialDirection === "ORIGINATED" && !initialOrigin ? opCall : initialOrigin;

  $("rgId").value = isEdit ? String(rg.id) : "";
  $("rgModalTitle").textContent = isEdit ? `Edit ARRL Radiogram NR ${rg.msg_number}` : "New ARRL Radiogram";
  $("rgNumber").value = rg?.msg_number || "";
  $("rgPrecedence").value = rg?.precedence || s.default_precedence || "R";
  $("rgHx").value = rg?.hx ?? (rg ? "" : s.default_hx || "");
  $("rgDirection").value = initialDirection;
  $("rgOrigin").value = resolvedOrigin;
  $("rgPlace").value = rg?.place_of_origin ?? (rg ? "" : s.operator_qth || "");
  $("rgTimeFiled").value = rg?.time_filed || nowUtcCompact();
  $("rgDateFiled").value = rg?.date_filed || nowUtcDateShort();
  $("rgToName").value = rg?.to_name || "";
  $("rgToCall").value = rg?.to_callsign || "";
  $("rgToAddress").value = rg?.to_address || "";
  $("rgToCity").value = rg?.to_city_state_zip || "";
  $("rgToPhone").value = rg?.to_phone || "";
  $("rgToEmail").value = rg?.to_email || "";
  $("rgMessageText").value = rg?.message_text || "";
  $("rgSignature").value = rg?.signature || "";
  $("rgNetName").value = rg?.net_name || "";
  $("rgStatus").value = rg?.status || "LISTED";
  $("rgRcvdFrom").value = rg?.received_from || "";
  $("rgRcvdAt").value = rg?.received_at || "";
  $("rgSentTo").value = rg?.sent_to || "";
  $("rgSentAt").value = rg?.sent_at || "";
  $("arlPicker").value = "";
  $("btnSaveAddAnother").classList.toggle("hidden", isEdit);
  updateComposerCheck();
  $("rgModal").classList.remove("hidden");
  $("rgToName").focus();
}

/**
 * Saves radiogram form asynchronously.
 * @param addAnother — add another input parameter.
 */
async function saveRadiogramForm(addAnother = false) {
  const idVal = $("rgId").value;
  const payload = {
    msg_number: $("rgNumber").value.trim(),
    precedence: $("rgPrecedence").value,
    hx: $("rgHx").value.trim(),
    direction: $("rgDirection").value,
    station_of_origin: $("rgOrigin").value.trim(),
    place_of_origin: $("rgPlace").value.trim(),
    time_filed: $("rgTimeFiled").value.trim(),
    date_filed: $("rgDateFiled").value.trim(),
    to_name: $("rgToName").value.trim(),
    to_callsign: $("rgToCall").value.trim(),
    to_address: $("rgToAddress").value.trim(),
    to_city_state_zip: $("rgToCity").value.trim(),
    to_phone: $("rgToPhone").value.trim(),
    to_email: $("rgToEmail").value.trim(),
    message_text: $("rgMessageText").value.trim(),
    signature: $("rgSignature").value.trim(),
    net_name: $("rgNetName").value.trim(),
    status: $("rgStatus").value,
    received_from: $("rgRcvdFrom").value.trim(),
    received_at: $("rgRcvdAt").value.trim(),
    sent_to: $("rgSentTo").value.trim(),
    sent_at: $("rgSentAt").value.trim(),
  };

  let saved;
  if (idVal) {
    saved = await api.updateRadiogram(Number(idVal), payload);
    showToast(`Radiogram NR ${saved.msg_number} updated`);
  } else {
    saved = await api.createRadiogram(payload);
    showToast(addAnother ? `NR ${saved.msg_number} saved — ready for next` : `Radiogram NR ${saved.msg_number} saved`);
  }
  state.selectedId = saved.id;
  await refreshAll();

  if (addAnother && !idVal) {
    const nextNum = /^\d+$/.test(payload.msg_number) ? String(Number(payload.msg_number) + 1) : "";
    openRgModal({
      msg_number: nextNum,
      precedence: payload.precedence,
      direction: payload.direction,
      station_of_origin: payload.station_of_origin,
      place_of_origin: payload.place_of_origin,
      net_name: payload.net_name,
      received_from: payload.received_from,
      received_at: payload.received_from ? nowUtcCompact() : "",
      time_filed: nowUtcCompact(),
      date_filed: nowUtcDateShort(),
    });
  } else {
    $("rgModal").classList.add("hidden");
  }
}

/**
 * Opens digital push modal asynchronously.
 * @param mode — mode input parameter.
 */
async function openDigitalPushModal(mode) {
  if (!state.selectedId) return;
  const rg = await api.getRadiogram(state.selectedId);
  if (!rg) return;
  const d = state.settings.digital;
  $("pushRgId").value = String(rg.id);
  $("pushMode").value = mode;
  $("digitalPushTitle").textContent = mode === "packet" ? `Push NR ${rg.msg_number} via Packet BBS` : `Push NR ${rg.msg_number} via Winlink`;
  $("pushToPacketField").classList.toggle("hidden", mode !== "packet");
  $("pushToWinlinkField").classList.toggle("hidden", mode !== "winlink");
  $("pushBbsTypeField").classList.toggle("hidden", mode !== "packet");
  $("pushToPacket").value = rg.to_callsign || (d.default_to && !d.default_to.includes("@") ? d.default_to : "");
  $("pushToWinlink").value = rg.to_email || d.default_to || "";
  $("pushBbsType").value = d.bpq_nts_type || "SP";
  $("pushSubject").value = await api.getDefaultBbsSubject(rg.id);
  $("pushResultBanner").classList.add("hidden");
  $("pushTranscript").classList.add("hidden");
  $("digitalPushModal").classList.remove("hidden");
}

/**
 * Sets pref tab.
 * @param tabName — tab name input parameter.
 */
function setPrefTab(tabName) {
  document.querySelectorAll("[data-pref-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.prefTab === tabName);
  });
  $("prefTabAppearance").classList.toggle("hidden", tabName !== "appearance");
  $("prefTabOperator").classList.toggle("hidden", tabName !== "operator");
  $("prefTabNts").classList.toggle("hidden", tabName !== "nts");
  $("prefTabQrz").classList.toggle("hidden", tabName !== "qrz");
  $("prefTabDigital").classList.toggle("hidden", tabName !== "digital");
  $("prefTabBackup").classList.toggle("hidden", tabName !== "backup");
  $("prefTabUpdates").classList.toggle("hidden", tabName !== "updates");
}

/**
 * Renders the QRZ verification status pill next to Test QRZ Login.
 * @param status — "verified", "unverified", or "invalid".
 */
function renderQrzStatusPill(status) {
  const pill = $("qrzStatusPill");
  if (!pill) return;
  pill.classList.remove("verified", "unverified", "failed");
  if (status === "verified") {
    pill.textContent = "Verified";
    pill.classList.add("verified");
  } else if (status === "invalid" || status === "failed") {
    pill.textContent = "Invalid";
    pill.classList.add("failed");
  } else {
    pill.textContent = "Unverified";
    pill.classList.add("unverified");
  }
}

/**
 * Updates digital prefs visibility.
 */
function updateDigitalPrefsVisibility() {
  const pkt = $("setDigPacket").checked;
  const wl = $("setDigWinlink").checked;
  const any = pkt || wl;
  $("setDigConfigBody").classList.toggle("hidden", !any);
  const pill = $("setDigStatusPill");
  pill.textContent = pkt && wl ? "Packet + Winlink" : pkt ? "Packet BBS" : wl ? "Winlink" : "Disabled";

  const method = $("setDigMethod").value;
  $("digPanelBpq").classList.toggle("hidden", method !== "bpq_telnet");
  $("digPanelPat").classList.toggle("hidden", method !== "pat");
  $("digPanelOutbox").classList.toggle("hidden", method === "bpq_telnet");
}

/**
 * Updates theme card selection.
 * @param themeId — theme ID input parameter.
 */
function updateThemeCardSelection(themeId) {
  state.draftTheme = themeId;
  document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themePick === themeId);
  });
  applyAppearance({
    theme: themeId,
    ui_font: $("setUiFont").value,
    mono_font: $("setMonoFont").value,
    font_size: Number($("setFontSize").value),
    callsign_size: Number($("setCallsignSize").value),
  });
}

/**
 * Opens preferences modal asynchronously.
 * @param initialTab — initial tab input parameter.
 */
async function openPreferencesModal(initialTab = "appearance") {
  const s = await api.getSettings();
  state.settings = s;
  state.draftTheme = s.theme;

  $("setUiFont").value = s.ui_font || "system";
  $("setMonoFont").value = s.mono_font || "cascadia";
  $("setFontSize").value = String(s.font_size || 14);
  $("setFontSizeVal").textContent = `${s.font_size || 14}px`;
  $("setFontSizeTip").textContent = `${s.font_size || 14}px`;
  $("setCallsignSize").value = String(s.callsign_size || 15);
  $("setCallsignSizeVal").textContent = `${s.callsign_size || 15}px`;
  $("setCallsignSizeTip").textContent = `${s.callsign_size || 15}px`;
  updateThemeCardSelection(s.theme);

  $("setOpCall").value = s.operator_call;
  $("setOpName").value = s.operator_name || "";
  $("setOpQth").value = s.operator_qth;
  $("setHomeGrid").value = s.home_grid || "EM22";
  $("setHomeCounty").value = s.home_county || "Smith";
  $("setHomeState").value = s.home_state || "TX";
  $("setLookupCacheTtl").value = String(s.lookup_cache_ttl_days || 30);
  $("setDefPrec").value = s.default_precedence;
  $("setDefHx").value = s.default_hx || "";
  $("setDefPrintLayout").value = s.default_print_layout || "1up";
  $("setAutoSyncSec").value = String(s.auto_sync_interval_sec ?? 30);
  $("setNextNum").value = String(s.next_msg_number);
  $("setQrzUser").value = s.qrz_user || "";
  $("setQrzPass").value = "";
  $("setQrzPass").placeholder = s.qrz_pass_set ? "•••••••• (saved — leave blank to keep)" : "Enter password to save/update";
  $("setClearQrzPass").checked = false;
  renderQrzStatusPill(s.qrz_status || (s.qrz_verified ? "verified" : "unverified"));
  $("qrzTestBanner").classList.add("hidden");
  $("setRgDir").value = s.radiograms_dir;
  $("dataDirPath").textContent = s.data_dir || s.radiograms_dir || "--";

  const d = s.digital;
  $("setDigPacket").checked = Boolean(d.packet_enabled);
  $("setDigWinlink").checked = Boolean(d.winlink_enabled);
  $("setDigMethod").value = d.method || "bpq_telnet";
  $("setDigDefaultTo").value = d.default_to || "";
  $("setBpqHost").value = d.bpq_host || "";
  $("setBpqPort").value = String(d.bpq_port || 8010);
  $("setBpqCmd").value = d.bpq_bbs_cmd ?? "BBS";
  $("setBpqUser").value = d.bpq_user || "";
  $("setBpqPass").value = "";
  $("setBpqPass").placeholder = d.bpq_pass_set ? "•••••••• (saved — leave blank to keep)" : "Enter BBS Telnet password";
  $("setClearBpqPass").checked = false;
  $("setBpqNtsType").value = d.bpq_nts_type || "SP";
  $("setBpqWlPrefix").value = d.bpq_wl_prefix ?? "RMS:";
  $("setBpqWebmail").value = d.bpq_webmail_url || "";
  $("setPatUrl").value = d.pat_url || "";
  $("setOutboxDir").value = d.outbox_dir || "";
  $("digitalTestBanner").classList.add("hidden");
  $("digitalTestTranscript").classList.add("hidden");
  updateDigitalPrefsVisibility();
  setPrefTab(initialTab);
  $("settingsModal").classList.remove("hidden");
}

/**
 * Closes preferences revert.
 */
function closePreferencesRevert() {
  if (state.settings) applyAppearance(state.settings);
  $("settingsModal").classList.add("hidden");
}

/**
 * Renders update status.
 * @param status — status input parameter.
 */
function renderUpdateStatus(status) {
  state.updateStatus = status;
  if (!status) return;
  $("updateVersionPill").textContent = `v${status.current_version || state.settings?.app_version || "0.1.0"}`;
  $("updateStatusText").textContent = status.message || "";
  const bannerBtn = $("btnUpdateBanner");
  if (status.update_available) {
    const verText = String(status.latest_version || "").replace(/^v/i, "");
    bannerBtn.textContent = verText ? `Update ${verText} is available` : "Update available";
    bannerBtn.classList.remove("hidden");
  } else {
    bannerBtn.classList.add("hidden");
  }
  const applyBtn = $("btnApplyUpdate");
  const canInstall = Boolean(status.update_available && status.can_self_update);
  applyBtn.classList.toggle("hidden", !canInstall);
  if (canInstall) {
    const verLabel = status.latest_version ? ` v${String(status.latest_version).replace(/^v/i, "")}` : "";
    applyBtn.textContent = `Download & Install${verLabel}`;
  }

  const relLink = $("updateReleaseLink");
  if (status.release_url) {
    relLink.href = status.release_url;
    relLink.classList.remove("hidden");
  }

  const notesEl = $("updateReleaseNotes");
  if (status.release_notes) {
    notesEl.textContent = status.release_notes;
    notesEl.classList.remove("hidden");
  } else {
    notesEl.classList.add("hidden");
  }
}

/**
 * Handles run update check asynchronously.
 * @param silent — silent input parameter.
 */
async function runUpdateCheck(silent = false) {
  try {
    if (!silent) $("updateStatusText").textContent = "Checking GitHub Releases...";
    const status = await api.checkUpdate();
    renderUpdateStatus(status);
    if (!silent) showToast(status.message || "Update check complete");
  } catch (err) {
    if (!silent) {
      $("updateStatusText").textContent = `Update check failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

/**
 * Opens SAR modal asynchronously.
 */
async function openSarModal() {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  $("sarMonth").value = ym;
  await loadSarStats(ym);
  $("sarModal").classList.remove("hidden");
}

/**
 * Loads SAR stats asynchronously.
 * @param month — month input parameter.
 */
async function loadSarStats(month) {
  const s = await api.getMonthlySarStats(month);
  $("sarGrid").innerHTML = `
    <div class="sar-card"><span>Originated (O)</span><span class="sar-val">${s.originated}</span></div>
    <div class="sar-card"><span>Received (R)</span><span class="sar-val">${s.received}</span></div>
    <div class="sar-card"><span>Sent / Relayed (S)</span><span class="sar-val">${s.sent}</span></div>
    <div class="sar-card"><span>Delivered (D)</span><span class="sar-val">${s.delivered}</span></div>
    <div class="sar-card"><span>Total SAR Points</span><span class="sar-val">${s.total}</span></div>
    <div class="sar-card"><span>BPL Eligible</span><span class="sar-val">${s.bpl_eligible ? "YES" : "NO"}</span></div>
  `;
}

/**
 * Syncs shared folder now asynchronously.
 */
async function syncSharedFolderNow() {
  const res = await api.importSharedFolder();
  await refreshAll();
  showToast(
    res.imported > 0
      ? `Imported ${res.imported} radiogram(s) from shared W5CDN folder`
      : "Shared W5CDN radiograms folder is in sync"
  );
}

/**
 * Inits asynchronously.
 */
async function init() {
  state.settings = await api.getSettings();
  applyAppearance(state.settings);
  applyPanelLayout(state.settings.panel_layout);
  updateTopbarTelemetry();
  updateClock();
  setInterval(updateClock, 1000);

  const arlList = await api.listArlTexts();
  const picker = $("arlPicker");
  for (const item of arlList) {
    const opt = document.createElement("option");
    opt.value = item.code;
    opt.textContent = `${item.code} — ${item.meaning.slice(0, 56)}`;
    picker.appendChild(opt);
  }

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.close).classList.add("hidden"));
  });

  document.querySelectorAll("[data-toggle-secret]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = $(btn.dataset.toggleSecret);
      const isHidden = inp.type === "password";
      inp.type = isHidden ? "text" : "password";
      btn.textContent = isHidden ? "Hide" : "Show";
    });
  });

  document.querySelectorAll("[data-pref-tab]").forEach((btn) => {
    btn.addEventListener("click", () => setPrefTab(btn.dataset.prefTab));
  });

  document.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    btn.addEventListener("click", () => updateThemeCardSelection(btn.dataset.themePick));
  });

  const liveFontPreview = () => {
    const uiPx = `${$("setFontSize").value}px`;
    const callPx = `${$("setCallsignSize").value}px`;
    $("setFontSizeVal").textContent = uiPx;
    $("setFontSizeTip").textContent = uiPx;
    $("setCallsignSizeVal").textContent = callPx;
    $("setCallsignSizeTip").textContent = callPx;
    applyAppearance({
      theme: state.draftTheme,
      ui_font: $("setUiFont").value,
      mono_font: $("setMonoFont").value,
      font_size: Number($("setFontSize").value),
      callsign_size: Number($("setCallsignSize").value),
    });
  };
  ["setUiFont", "setMonoFont", "setFontSize", "setCallsignSize"].forEach((id) => {
    $(id).addEventListener("input", liveFontPreview);
    $(id).addEventListener("change", liveFontPreview);
  });

  // ─── Dockable Panel Controls & Presets ────────────────────────────────────
  const openPanelsModal = () => $("panelsModal").classList.remove("hidden");
  $("btnOpenPanels").addEventListener("click", openPanelsModal);
  $("btnRailPanels").addEventListener("click", openPanelsModal);

  $("btnRailToggleQueues").addEventListener("click", async () => {
    state.panelLayout.queues.visible = !state.panelLayout.queues.visible;
    applyPanelLayout(state.panelLayout);
    await persistPanelLayout();
  });

  $("btnRailToggleDetail").addEventListener("click", async () => {
    state.panelLayout.detail.visible = !state.panelLayout.detail.visible;
    applyPanelLayout(state.panelLayout);
    await persistPanelLayout();
  });

  document.querySelectorAll("[data-panel-hide]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pId = btn.dataset.panelHide;
      if (state.panelLayout[pId]) {
        state.panelLayout[pId].visible = false;
        applyPanelLayout(state.panelLayout);
        await persistPanelLayout();
      }
    });
  });

  document.querySelectorAll("[data-panel-vis]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      const pId = chk.dataset.panelVis;
      if (state.panelLayout[pId]) {
        state.panelLayout[pId].visible = chk.checked;
        applyPanelLayout(state.panelLayout);
        await persistPanelLayout();
      }
    });
  });

  const handleSetPanelPos = async (spec) => {
    const [pId, pos] = spec.split(":");
    if (state.panelLayout[pId]) {
      state.panelLayout[pId].visible = true;
      state.panelLayout[pId].position = pos;
      applyPanelLayout(state.panelLayout);
      await persistPanelLayout();
    }
  };

  document.querySelectorAll("[data-set-panel-pos]").forEach((btn) => {
    btn.addEventListener("click", () => handleSetPanelPos(btn.dataset.setPanelPos));
  });
  document.querySelectorAll("[data-panel-dock]").forEach((btn) => {
    btn.addEventListener("click", () => handleSetPanelPos(btn.dataset.panelDock));
  });

  document.querySelectorAll("[data-layout-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const preset = btn.dataset.layoutPreset;
      if (preset === "standard") {
        applyPanelLayout({
          queues: { visible: true, position: "left" },
          detail: { visible: true, position: "right" },
          vfo: { visible: true },
          footer: { visible: true },
        });
      } else if (preset === "wideQueue") {
        applyPanelLayout({
          queues: { visible: true, position: "top" },
          detail: { visible: true, position: "bottom" },
          vfo: { visible: true },
          footer: { visible: true },
        });
      } else if (preset === "queueOnly") {
        applyPanelLayout({
          queues: { visible: false, position: "left" },
          detail: { visible: false, position: "right" },
          vfo: { visible: true },
          footer: { visible: true },
        });
      }
      await persistPanelLayout();
    });
  });

  // ─── Topbar & Left Rail Actions ───────────────────────────────────────────
  $("appVersionPill").addEventListener("click", () => openPreferencesModal("updates"));
  $("btnUpdateBanner").addEventListener("click", () => openPreferencesModal("updates"));
  $("lookupSourcePill").addEventListener("click", () => openPreferencesModal("qrz"));
  $("btnSettings").addEventListener("click", () => openPreferencesModal("appearance"));
  $("btnRailPrefs").addEventListener("click", () => openPreferencesModal("appearance"));
  $("btnShortcuts").addEventListener("click", () => $("shortcutsModal").classList.remove("hidden"));
  $("btnCancelPrefs").addEventListener("click", closePreferencesRevert);
  $("btnCancelPrefsTop").addEventListener("click", closePreferencesRevert);

  $("btnNewRg").addEventListener("click", () => openRgModal(null));
  $("btnRailNewRg").addEventListener("click", () => openRgModal(null));
  $("btnSaveAddAnother").addEventListener("click", () => saveRadiogramForm(true));
  $("rgForm").addEventListener("submit", (e) => {
    e.preventDefault();
    saveRadiogramForm(false);
  });

  document.querySelectorAll("[data-queue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.queue = btn.dataset.queue;
      state.bookFilter = null;
      document.querySelectorAll("[data-queue]").forEach((b) => b.classList.toggle("active", b === btn));
      refreshAll();
    });
  });

  $("booksList").addEventListener("click", async (e) => {
    const copyBtn = e.target.closest("[data-copy-book]");
    if (copyBtn) {
      e.stopPropagation();
      const txt = await api.formatBookText(Number(copyBtn.dataset.copyBook));
      await navigator.clipboard.writeText(txt);
      showToast("Book message copied to clipboard");
      return;
    }
    const card = e.target.closest("[data-book-id]");
    if (card) {
      const id = Number(card.dataset.bookId);
      state.bookFilter = state.bookFilter === id ? null : id;
      state.queue = "all";
      refreshAll();
    }
  });

  $("searchInput").addEventListener("input", (e) => {
    state.search = e.target.value;
    refreshAll();
  });

  $("chkSelectAll").addEventListener("change", (e) => {
    state.checkedIds.clear();
    if (e.target.checked) state.radiograms.forEach((rg) => state.checkedIds.add(rg.id));
    renderTable();
  });

  $("rgTbody").addEventListener("click", async (e) => {
    const chk = e.target.closest("[data-chk-id]");
    if (chk) {
      const id = Number(chk.dataset.chkId);
      if (chk.checked) state.checkedIds.add(id);
      else state.checkedIds.delete(id);
      return;
    }
    const tr = e.target.closest("[data-rg-id]");
    if (!tr) return;
    const rg = await api.getRadiogram(Number(tr.dataset.rgId));
    if (rg) {
      await renderDetail(rg);
      renderTable();
    }
  });

  // ─── Callsign Lookups (Addressee, Origin & Operator Preferences) ──────────
  $("btnLookupToCall").addEventListener("click", async () => {
    const call = $("rgToCall").value.trim().toUpperCase();
    if (!call) return showToast("Enter a callsign in To Callsign first");
    const res = await api.lookupCallsign(call);
    if (!res.found) return showToast(res.message || `No record for ${call}`);
    if (res.name) $("rgToName").value = res.name;
    if (res.address) $("rgToAddress").value = res.address;
    if (res.city_state_zip) $("rgToCity").value = res.city_state_zip;
    if (res.email) $("rgToEmail").value = res.email;
    showToast(`Filled ${res.callsign} from ${res.source.toUpperCase()}`);
  });

  $("btnLookupOriginCall").addEventListener("click", async () => {
    const call = $("rgOrigin").value.trim().toUpperCase();
    if (!call) return showToast("Enter a Station of Origin callsign first");
    const res = await api.lookupCallsign(call);
    if (!res.found) return showToast(res.message || `No record for ${call}`);
    if (res.qth || res.city_state_zip) {
      $("rgPlace").value = res.qth || res.city_state_zip;
    }
    showToast(`Origin ${res.callsign} → ${res.qth || res.city_state_zip} (${res.source.toUpperCase()})`);
  });

  $("btnPrefLookupOpCall").addEventListener("click", async () => {
    const call = $("setOpCall").value.trim().toUpperCase();
    if (!call) return showToast("Enter your Operator Callsign first");
    const res = await api.lookupCallsign(call, true);
    if (!res.found) return showToast(res.message || `No record for ${call}`);
    if (res.name) $("setOpName").value = res.name;
    if (res.qth || res.city_state_zip) {
      $("setOpQth").value = res.qth || res.city_state_zip;
    }
    if (res.grid) $("setHomeGrid").value = res.grid;
    if (res.county) $("setHomeCounty").value = res.county;
    if (res.state) $("setHomeState").value = res.state;
    showToast(`Filled ${res.callsign} profile from ${res.source.toUpperCase()}`);
  });

  const syncDirectionFromOrigin = () => {
    const originVal = $("rgOrigin").value.trim().toUpperCase();
    const opCall = getOperatorCallUpper();
    if (!originVal) return;
    if (originVal !== opCall) {
      $("rgDirection").value = "INBOUND";
    } else {
      $("rgDirection").value = "ORIGINATED";
    }
  };
  $("rgOrigin").addEventListener("input", syncDirectionFromOrigin);
  $("rgOrigin").addEventListener("change", syncDirectionFromOrigin);
  $("rgDirection").addEventListener("change", () => {
    const dir = $("rgDirection").value;
    const opCall = getOperatorCallUpper();
    if (dir === "ORIGINATED") {
      $("rgOrigin").value = opCall;
      if (!$("rgPlace").value.trim() && state.settings?.operator_qth) {
        $("rgPlace").value = state.settings.operator_qth;
      }
    } else if (dir === "INBOUND") {
      if ($("rgOrigin").value.trim().toUpperCase() === opCall) {
        $("rgOrigin").value = "";
      }
    }
  });

  $("rgMessageText").addEventListener("input", updateComposerCheck);
  $("btnInsertX").addEventListener("click", () => {
    const ta = $("rgMessageText");
    ta.value = `${ta.value.trimEnd()}${ta.value.trim() ? " " : ""}X `;
    updateComposerCheck();
    ta.focus();
  });
  $("arlPicker").addEventListener("change", (e) => {
    if (!e.target.value) return;
    const ta = $("rgMessageText");
    ta.value = `${ta.value.trimEnd()}${ta.value.trim() ? " " : ""}${e.target.value} `;
    e.target.value = "";
    updateComposerCheck();
    ta.focus();
  });
  $("hxChips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-hx]");
    if (!chip) return;
    const cur = $("rgHx").value.trim().toUpperCase();
    const code = chip.dataset.hx;
    if (!cur.split(/\s+/).includes(code)) {
      $("rgHx").value = cur ? `${cur} ${code}` : code;
    }
  });

  $("btnEditRg").addEventListener("click", async () => {
    if (!state.selectedId) return;
    const rg = await api.getRadiogram(state.selectedId);
    if (rg) openRgModal(rg);
  });
  $("btnCopyText").addEventListener("click", async () => {
    if (!state.selectedId) return;
    const txt = await api.formatRadiogramText(state.selectedId);
    await navigator.clipboard.writeText(txt);
    showToast("ARRL Radiogram copied to clipboard");
  });
  $("btnPrint1Up").addEventListener("click", () => state.selectedId && api.printRadiograms([state.selectedId], "1up"));
  $("btnPrint2Up").addEventListener("click", () => state.selectedId && api.printRadiograms([state.selectedId], "2up"));
  $("btnPrintSelected2Up").addEventListener("click", () => {
    const ids = state.checkedIds.size ? [...state.checkedIds] : state.radiograms.map((r) => r.id);
    if (!ids.length) return showToast("No radiograms to print");
    api.printRadiograms(ids, state.settings?.default_print_layout || "2up");
  });
  $("btnPushPacket").addEventListener("click", () => openDigitalPushModal("packet"));
  $("btnPushWinlink").addEventListener("click", () => openDigitalPushModal("winlink"));

  $("digitalPushForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = $("pushMode").value;
    const to_address = mode === "packet" ? $("pushToPacket").value.trim() : $("pushToWinlink").value.trim();
    const res = await api.pushRadiogramDigital({
      radiogram_id: Number($("pushRgId").value),
      mode,
      to_address,
      bbs_type: $("pushBbsType").value,
      subject: $("pushSubject").value.trim(),
    });
    const banner = $("pushResultBanner");
    banner.textContent = res.message;
    banner.className = `status-banner ${res.ok ? "ok" : "err"}`;
    const tr = $("pushTranscript");
    tr.textContent = res.transcript || "";
    tr.classList.toggle("hidden", !res.transcript);
    if (res.ok) {
      showToast(res.message);
      await refreshAll();
    }
  });

  $("btnDeleteRg").addEventListener("click", async () => {
    if (!state.selectedId) return;
    if (!window.confirm("Delete this radiogram and its synced .txt file?")) return;
    await api.deleteRadiogram(state.selectedId);
    state.selectedId = null;
    showToast("Radiogram deleted");
    await refreshAll();
  });

  document.querySelectorAll("[data-quick-status]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.selectedId) return;
      const status = btn.dataset.quickStatus;
      const patch = { status };
      if (status === "DELIVERED") patch.delivered_at = nowUtcCompact();
      if (status === "RELAYED") patch.sent_at = nowUtcCompact();
      await api.updateRadiogram(state.selectedId, patch);
      showToast(`Marked ${status}`);
      await refreshAll();
    });
  });

  const openSvc = async (kind) => {
    if (!state.selectedId) return;
    const draft = await api.buildSvcDraft(state.selectedId, kind);
    await api.updateRadiogram(state.selectedId, { svc_sent_at: nowUtcCompact() });
    openRgModal(draft);
  };
  $("btnSvcDelivered").addEventListener("click", () => openSvc("delivered"));
  $("btnSvcRelayed").addEventListener("click", () => openSvc("relayed"));
  $("btnSvcUndeliv").addEventListener("click", () => openSvc("undeliverable"));

  const openNewBookModal = () => {
    $("bookOrigin").value = state.settings.operator_call;
    $("bookPlace").value = state.settings.operator_qth;
    $("bookSignature").value = state.settings.operator_call;
    $("bookModal").classList.remove("hidden");
    $("bookTitle").focus();
  };
  $("btnNewBook").addEventListener("click", openNewBookModal);
  $("btnRailNewBook").addEventListener("click", openNewBookModal);

  $("bookForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const lines = $("bookAddressees")
      .value.split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter(Boolean);
    const addressees = lines.map((ln) => {
      const [to_name = "", to_callsign = "", to_address = "", to_city_state_zip = "", to_phone = ""] = ln
        .split("|")
        .map((p) => p.trim());
      return { to_name, to_callsign, to_address, to_city_state_zip, to_phone };
    });
    const startVal = Number.parseInt($("bookStartNum").value.trim(), 10);
    const res = await api.createBook({
      title: $("bookTitle").value.trim(),
      precedence: $("bookPrecedence").value,
      hx: $("bookHx").value.trim(),
      station_of_origin: $("bookOrigin").value.trim(),
      place_of_origin: $("bookPlace").value.trim(),
      signature: $("bookSignature").value.trim(),
      message_text: $("bookMessageText").value.trim(),
      start_number: Number.isFinite(startVal) && startVal > 0 ? startVal : undefined,
      addressees,
    });
    $("bookModal").classList.add("hidden");
    $("bookForm").reset();
    showToast(`Created Book "${res.book.title}" (${res.members.length} radiograms)`);
    await refreshAll();
  });

  $("btnOpenFolder").addEventListener("click", () => api.openRadiogramsFolder());
  $("btnOpenDataFolder").addEventListener("click", () => api.openDataFolder());
  $("btnSyncSharedFolder").addEventListener("click", syncSharedFolderNow);
  $("btnRailSyncFolder").addEventListener("click", syncSharedFolderNow);
  $("btnReloadSharedFolder").addEventListener("click", syncSharedFolderNow);

  $("btnSarModal").addEventListener("click", openSarModal);
  $("btnRailSar").addEventListener("click", openSarModal);
  $("sarMonth").addEventListener("change", (e) => loadSarStats(e.target.value));

  $("btnPickFolder").addEventListener("click", async () => {
    const picked = await api.pickFolder("Select Shared Radiograms Routing Folder");
    if (picked) $("setRgDir").value = picked;
  });
  $("btnPickOutbox").addEventListener("click", async () => {
    const picked = await api.pickFolder("Select Outbox Drop Folder");
    if (picked) $("setOutboxDir").value = picked;
  });

  $("btnExportBackup").addEventListener("click", async () => {
    const res = await api.exportBackup();
    showToast(res.message);
  });
  $("btnRestoreBackup").addEventListener("click", async () => {
    const res = await api.restoreBackup();
    if (res.ok) {
      showToast(res.message);
      state.settings = await api.getSettings();
      applyAppearance(state.settings);
      applyPanelLayout(state.settings.panel_layout);
      await refreshAll();
    } else if (res.message && !/cancelled/i.test(res.message)) {
      showErrorDialog("Backup Restore Failed", res.message, "Preferences -> Backup & Restore");
    } else if (res.message) {
      showToast(res.message);
    }
  });

  const renderUpdateProgress = (prog) => {
    const wrap = $("updateProgressWrap");
    const bar = $("updateProgressBar");
    const meta = $("updateProgressMeta");
    if (!wrap || !bar || !meta) return;
    if (!prog || prog.stage === "idle") {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const pct = typeof prog.percent === "number" ? Math.max(0, Math.min(100, prog.percent)) : (prog.stage === "installing" ? 100 : 12);
    bar.style.width = `${pct}%`;
    meta.textContent = prog.message || "Updating...";
    if (prog.message) $("updateStatusText").textContent = prog.message;
  };

  $("btnCheckUpdate").addEventListener("click", () => runUpdateCheck(false));
  $("btnApplyUpdate").addEventListener("click", async () => {
    const status = state.updateStatus;
    const targetVer = status?.latest_version ? `v${String(status.latest_version).replace(/^v/i, "")}` : "the latest version";
    if (!window.confirm(`Download, SHA-256 verify, and install ${targetVer}?\n\nA backup (nts_traffic.pre_update.bak) will be created automatically, and W5CDN NTS Traffic Manager will install the update and restart.`)) {
      return;
    }
    const applyBtn = $("btnApplyUpdate");
    const checkBtn = $("btnCheckUpdate");
    applyBtn.disabled = true;
    checkBtn.disabled = true;
    applyBtn.textContent = "Downloading...";
    renderUpdateProgress({ stage: "checking", percent: 5, message: `Starting update to ${targetVer}...` });

    const pollTimer = setInterval(async () => {
      try {
        const p = typeof api.getUpdateProgress === "function" ? await api.getUpdateProgress() : null;
        if (p && p.stage && p.stage !== "idle") {
          renderUpdateProgress(p);
          if (p.stage === "downloading" && typeof p.percent === "number") {
            applyBtn.textContent = `Downloading ${p.percent}%...`;
          } else if (p.stage === "verifying") {
            applyBtn.textContent = "Verifying SHA-256...";
          } else if (p.stage === "backing_up") {
            applyBtn.textContent = "Backing up...";
          } else if (p.stage === "installing") {
            applyBtn.textContent = "Installing & Restarting...";
          }
        }
      } catch {
        // ignore transient poll errors while closing
      }
    }, 250);

    try {
      const res = await api.applyUpdate();
      if (!res?.ok) {
        renderUpdateProgress({ stage: "idle" });
        const errMsg = res?.message || "Update failed.";
        $("updateStatusText").textContent = `Update failed: ${errMsg}`;
        showErrorDialog("Update Failed", errMsg, "Application Updates");
        applyBtn.disabled = false;
        renderUpdateStatus(state.updateStatus);
      } else {
        $("updateStatusText").textContent = res.message || "Installing update and restarting...";
        renderUpdateProgress({ stage: "installing", percent: 100, message: res.message || "Installing update and restarting..." });
        $("btnUpdateBanner")?.classList.add("hidden");
        applyBtn.textContent = "Installing & Restarting...";
        showToast(res.message || "Update verified. Installing and restarting...");
      }
    } catch (err) {
      renderUpdateProgress({ stage: "idle" });
      const errMsg = err instanceof Error ? err.message : String(err);
      $("updateStatusText").textContent = `Update failed: ${errMsg}`;
      showErrorDialog("Update Failed", errMsg, "Application Updates");
      applyBtn.disabled = false;
      renderUpdateStatus(state.updateStatus);
    } finally {
      clearInterval(pollTimer);
      checkBtn.disabled = false;
    }
  });

  const markQrzUnverified = () => renderQrzStatusPill("unverified");
  $("setQrzUser").addEventListener("input", markQrzUnverified);
  $("setQrzPass").addEventListener("input", markQrzUnverified);
  $("setClearQrzPass").addEventListener("change", markQrzUnverified);

  $("btnTestQrz").addEventListener("click", async () => {
    const userVal = $("setQrzUser").value.trim();
    const passVal = $("setQrzPass").value;
    const clearPass = $("setClearQrzPass").checked;
    if (userVal !== (state.settings?.qrz_user || "") || passVal || clearPass) {
      state.settings = await api.updateSettings({
        qrz_user: userVal,
        qrz_pass: !clearPass && passVal ? passVal : undefined,
        clear_qrz_pass: clearPass,
      });
      $("setQrzPass").value = "";
      $("setQrzPass").placeholder = state.settings.qrz_pass_set
        ? "•••••••• (saved — leave blank to keep)"
        : "Enter password to save/update";
      $("setClearQrzPass").checked = false;
      updateTopbarTelemetry();
    }
    const res = await api.testQrzLogin({
      user: userVal,
      pass: passVal,
    });
    const banner = $("qrzTestBanner");
    banner.textContent = res.message;
    banner.className = `status-banner ${res.ok ? "ok" : "err"}`;
    if (state.settings) {
      state.settings.qrz_verified = Boolean(res.ok);
      state.settings.qrz_status = res.ok ? "verified" : "invalid";
    }
    renderQrzStatusPill(res.ok ? "verified" : "invalid");
    updateTopbarTelemetry();
  });

  window.addEventListener("focus", async () => {
    if (!$("settingsModal")?.classList.contains("hidden")) return;
    try {
      state.settings = await api.getSettings();
      updateTopbarTelemetry();
    } catch {
      // ignore transient focus refresh errors
    }
  });

  $("setDigPacket").addEventListener("change", updateDigitalPrefsVisibility);
  $("setDigWinlink").addEventListener("change", updateDigitalPrefsVisibility);
  $("setDigMethod").addEventListener("change", updateDigitalPrefsVisibility);

  $("btnTestDigital").addEventListener("click", async () => {
    state.settings = await api.updateSettings({
      digital: {
        packet_enabled: $("setDigPacket").checked,
        winlink_enabled: $("setDigWinlink").checked,
        method: $("setDigMethod").value,
        default_to: $("setDigDefaultTo").value.trim(),
        bpq_host: $("setBpqHost").value.trim(),
        bpq_port: Number.parseInt($("setBpqPort").value, 10) || 8010,
        bpq_bbs_cmd: $("setBpqCmd").value.trim(),
        bpq_user: $("setBpqUser").value.trim(),
        bpq_pass: $("setBpqPass").value || undefined,
        clear_bpq_pass: $("setClearBpqPass").checked,
        bpq_nts_type: $("setBpqNtsType").value,
        bpq_wl_prefix: $("setBpqWlPrefix").value.trim(),
        bpq_webmail_url: $("setBpqWebmail").value.trim(),
        pat_url: $("setPatUrl").value.trim(),
        outbox_dir: $("setOutboxDir").value.trim(),
      },
    });
    const res = await api.testDigitalConnection({ bpq_pass: $("setBpqPass").value });
    const banner = $("digitalTestBanner");
    banner.textContent = res.message;
    banner.className = `status-banner ${res.ok ? "ok" : "err"}`;
    const tr = $("digitalTestTranscript");
    tr.textContent = res.transcript || "";
    tr.classList.toggle("hidden", !res.transcript);
  });

  let autoSyncTimer = null;
  const resetAutoSyncTimer = () => {
    if (autoSyncTimer) {
      clearInterval(autoSyncTimer);
      autoSyncTimer = null;
    }
    const sec = Number(state.settings?.auto_sync_interval_sec ?? 30);
    if (Number.isFinite(sec) && sec >= 5) {
      autoSyncTimer = setInterval(async () => {
        const res = await api.importSharedFolder();
        if (res.imported > 0) {
          await refreshAll();
          showToast(`Auto-imported ${res.imported} radiogram(s) from shared folder`);
        }
      }, sec * 1000);
    }
  };
  resetAutoSyncTimer();

  $("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.settings = await api.updateSettings({
      operator_call: $("setOpCall").value.trim(),
      operator_name: $("setOpName").value.trim(),
      operator_qth: $("setOpQth").value.trim(),
      home_grid: $("setHomeGrid").value.trim(),
      home_county: $("setHomeCounty").value.trim(),
      home_state: $("setHomeState").value.trim(),
      lookup_cache_ttl_days: Number.parseInt($("setLookupCacheTtl").value, 10) || 30,
      default_precedence: $("setDefPrec").value,
      default_hx: $("setDefHx").value.trim(),
      default_print_layout: $("setDefPrintLayout").value,
      auto_sync_interval_sec: Number.parseInt($("setAutoSyncSec").value, 10) || 0,
      next_msg_number: Number.parseInt($("setNextNum").value, 10) || 1,
      radiograms_dir: $("setRgDir").value.trim(),
      theme: state.draftTheme,
      ui_font: $("setUiFont").value,
      mono_font: $("setMonoFont").value,
      font_size: Number($("setFontSize").value),
      callsign_size: Number($("setCallsignSize").value),
      qrz_user: $("setQrzUser").value.trim(),
      qrz_pass: $("setQrzPass").value || undefined,
      clear_qrz_pass: $("setClearQrzPass").checked,
      digital: {
        packet_enabled: $("setDigPacket").checked,
        winlink_enabled: $("setDigWinlink").checked,
        method: $("setDigMethod").value,
        default_to: $("setDigDefaultTo").value.trim(),
        bpq_host: $("setBpqHost").value.trim(),
        bpq_port: Number.parseInt($("setBpqPort").value, 10) || 8010,
        bpq_bbs_cmd: $("setBpqCmd").value.trim(),
        bpq_user: $("setBpqUser").value.trim(),
        bpq_pass: $("setBpqPass").value || undefined,
        clear_bpq_pass: $("setClearBpqPass").checked,
        bpq_nts_type: $("setBpqNtsType").value,
        bpq_wl_prefix: $("setBpqWlPrefix").value.trim(),
        bpq_webmail_url: $("setBpqWebmail").value.trim(),
        pat_url: $("setPatUrl").value.trim(),
        outbox_dir: $("setOutboxDir").value.trim(),
      },
    });
    applyAppearance(state.settings);
    updateTopbarTelemetry();
    syncDigitalButtonsVisibility();
    resetAutoSyncTimer();
    $("settingsModal").classList.add("hidden");
    showToast("Preferences saved & synced to W5CDN Suite");
    await refreshAll();
  });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
      e.preventDefault();
      openRgModal(null);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      $("searchInput").focus();
      $("searchInput").select();
    } else if ((e.ctrlKey || e.metaKey) && e.key === ".") {
      if (document.activeElement === $("rgMessageText")) {
        e.preventDefault();
        $("btnInsertX").click();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
      e.preventDefault();
      openPreferencesModal("appearance");
    } else if (e.altKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      openPanelsModal();
    } else if (e.altKey && e.key.toLowerCase() === "q") {
      e.preventDefault();
      $("btnRailToggleQueues").click();
    } else if (e.altKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      $("btnRailToggleDetail").click();
    } else if (e.altKey && e.key.toLowerCase() === "m") {
      e.preventDefault();
      openSarModal();
    } else if (e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openNewBookModal();
    } else if (
      e.key === "?" &&
      !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "")
    ) {
      e.preventDefault();
      $("shortcutsModal").classList.remove("hidden");
    } else if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((el) => {
        if (el.id === "settingsModal") closePreferencesRevert();
        else el.classList.add("hidden");
      });
    }
  });

  $("btnErrorDismiss")?.addEventListener("click", dismissErrorDialog);
  $("btnErrorCloseTop")?.addEventListener("click", dismissErrorDialog);
  $("btnErrorCopy")?.addEventListener("click", async () => {
    try {
      let textToCopy = lastErrorDialogState.message;
      try {
        if (typeof api.buildBugReport === "function") {
          const rep = await api.buildBugReport({
            title: lastErrorDialogState.title,
            error: lastErrorDialogState.message,
            context: lastErrorDialogState.context,
          });
          if (rep?.markdown) textToCopy = rep.markdown;
        }
      } catch {
        // fall back to raw message
      }
      await navigator.clipboard.writeText(textToCopy);
      $("btnErrorCopy").textContent = "Copied!";
      setTimeout(() => {
        if ($("btnErrorCopy")) $("btnErrorCopy").textContent = "Copy Error";
      }, 1800);
    } catch {
      $("btnErrorCopy").textContent = "Copy Failed";
    }
  });
  $("btnErrorReportBug")?.addEventListener("click", () => {
    void openGitHubBugReport({
      title: `Bug: ${lastErrorDialogState.message.split(/\r?\n/)[0].slice(0, 72)}`,
      error: lastErrorDialogState.message,
      context: lastErrorDialogState.context,
    });
  });
  $("btnHelpReportBug")?.addEventListener("click", () => {
    void openGitHubBugReport({ context: "Reported from Help dialog" });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const reason = ev?.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || "Unexpected error");
    showErrorDialog("Unexpected Error", msg);
  });

  initDockResizers();
  await refreshSuiteAppSwitcher();
  await refreshAll();
  void runUpdateCheck(true);
}

window.refreshSuiteAppSwitcher = refreshSuiteAppSwitcher;
init();
