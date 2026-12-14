# W5CDN NTS Traffic Manager (`v0.2.0`) — Architecture & Operator Guide

![W5CDN NTS Traffic Manager Architecture Diagram](architecture.png)

> **Editable draw.io Diagram:** Both [`docs/architecture.drawio`](architecture.drawio) and [`docs/architecture.png`](architecture.png) contain embedded draw.io (`<mxfile>`) vector graph models. Open either file directly in [**draw.io**](https://app.diagrams.net/) or the VS Code Draw.io Integration extension to inspect or edit any component, queue, or data flow.

---

## 1. Application Overview

**W5CDN NTS Traffic Manager** (`v0.2.0`) is a standalone, offline-first **ARRL National Traffic System (NTS) Radiogram, Book Message, Printing, and Digital Delivery Studio** for Windows and Linux built with **Electron + TypeScript + SQLite** and powered by [`w5cdn-suite-core`](https://github.com/edenhare/w5cdn-suite-core) (`v0.6.0`).

It is purpose-built for traffic handlers, Official Relay Stations (ORS), Section Traffic Managers (STM), and Emergency Operations Centers (EOCs) who need:
- A keyboard-first **ARRL Radiogram Composer** with automatic `CHECK` word counting (including automatic `ARL` prefixing when `ARL ONE`–`ARL SEVENTY` numbered texts are used), `HX` handling instruction chips, and a **`Save & Add Another`** rapid copy workflow.
- **ARRL Book Messages** for originating a single preamble/body/signature to multiple recipients with sequential numbering.
- **Action-Driven Traffic Queues** (`Needs Action`, `Ready for Relay`, `Follow-Up HXC/HXD/HXB`, `Booked Messages`, `Archive`, and `All Messages`) with a chronological **Handling Audit Log**.
- **One-Click `SVC` Service Message Generation** (`ARL FORTY SEVEN` delivered, relayed, `ARL SIXTY SEVEN` undeliverable, or `HXB` expired/cancelled).
- **1-Up Full-Sheet & 2-Up Compact Printable ARRL Radiogram Forms** via native OS print dialogs.
- **Direct Digital Delivery** over **LinBPQ / BPQ32 Telnet** (`SP`, `ST`, or `SP RMS:` Winlink), **Pat Winlink**, or staged **Outbox** files.
- **Monthly SAR (Station Activity Report) & BPL (Brass Pounders League)** point calculators.

---

## 2. System Architecture & Process Model

1. **Sandboxed Chromium Renderer (`src/renderer/index.html`, `styles.css`, `app.js`)**:
   - Runs with `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`.
   - Renders the 4-zone dockable cockpit (Left/Right/Top/Bottom docks with drag resizers and collapsible panels), the Radiogram & Book Composer, the Detail Inspector, the SAR/BPL Tally modal, and the 4-tab scrollable Preferences dialog across all 9 W5CDN cockpit themes.
2. **ContextBridge Preload (`src/main/preload.ts`)**:
   - Exposes a strictly typed `window.ntsApi` object over `ipcRenderer.invoke`—zero localhost HTTP server or TCP port binding is used.
3. **Electron Main Process & `NtsServiceLayer` (`src/main/main.ts`, `src/main/ipc.ts`)**:
   - Enforces a single-instance lock (`app.requestSingleInstanceLock()`) so launching a second copy restores and focuses the active window.
   - Persists and restores window dimensions, coordinates, and maximized state in `%APPDATA%\W5CDN\NTS\window-state.json`.
   - Guards external navigation (`setWindowOpenHandler` and `will-navigate`) through `sanitizeHttpUrl()` + `shell.openExternal()`.
4. **SQLite Persistence & Two-Way Shared Folder Sync (`src/main/db.ts` + `w5cdn-suite-core`)**:
   - Stores `settings`, `operators`, `radiograms`, `radiogram_books`, and `handling_log` in `%APPDATA%\W5CDN\NTS\nts_traffic.db` using atomic `.tmp` → `.db` rename writes.
   - Automatically exports every created/updated radiogram to `%APPDATA%\W5CDN\shared\radiograms/` as an official ARRL `.txt` file and polls that folder every `auto_sync_interval_sec` (default 30s) to import radiograms logged in **W5CDN Net Logger**.

---

## 3. Inter-Relationships Across the W5CDN Suite

| Sibling Application | Shared Mechanism | How They Work Together |
| :--- | :--- | :--- |
| **[W5CDN Net Logger](https://github.com/edenhare/w5cdn-net-logger)** (`v0.3.0+`) | **`W5CDN/shared/radiograms/*.txt`** | When an NCS logs a radiogram during an active voice net in **Net Logger**, it is written immediately to `W5CDN/shared/radiograms/`. **NTS Traffic Manager**'s background auto-sync imports that `.txt` file into its **Needs Action / Ready for Relay** queue within seconds—and any status update (`RELAYED`, `DELIVERED`) made in **NTS Traffic Manager** syncs back to the `.txt` file so **Net Logger**'s Radiograms panel stays in sync. |
| **Net Logger & [W5CDN RadioPlanner](https://github.com/edenhare/w5cdn-radio-planner)** (`v0.4.0+`) | **Left-Rail Tool Launcher (`#suiteAppSwitcher`)** | The left rail (just above Panels/Prefs) automatically detects whether **RadioPlanner** and/or **Net Logger** are installed on your PC. Click **Planner** or **Logger** to launch or focus them directly from **NTS Traffic Manager**. (If neither sibling app is installed, the section hides itself.) |
| **Net Logger & RadioPlanner** | **4-Group Shared Preferences (`W5CDN/shared/config.txt`)** | Updating your **Station Callsign**, **Operator Name**, **Default Place of Origin / QTH**, **Home Grid**, **County/State**, **Lookup Cache TTL**, or **NTS Radiogram Defaults** in **Preferences → Station & Defaults** atomically updates `W5CDN/shared/config.txt` so all three apps share your station profile. |
| **Net Logger & RadioPlanner** | **Shared Offline Callsign Cache (`W5CDN/shared/operators-cache.json`)** | Any callsign looked up in **Net Logger** or **RadioPlanner** is cached in `W5CDN/shared/operators-cache.json`. When you type that callsign into the Addressee field in **NTS Traffic Manager** and click **🔍 Lookup**—even completely offline in the field—their name, address, city/state/ZIP, and grid populate immediately. |

---

## 4. "How Do I ..." — Operator Workflow Guide

### How do I originate or copy a new ARRL Radiogram?
- **Outcome:** A complete, word-count-verified ARRL Radiogram is saved to your local SQLite database, logged in the Handling Audit Log, and written as a standard `.txt` file to `W5CDN/shared/radiograms/`.
- **How to Achieve It:**
  1. Press **`Ctrl+N`** (or click **+ New Radiogram** in the top bar).
  2. Verify the auto-incremented **Message Number (`NR`)**, **Precedence** (`R`, `W`, `P`, or `EMERGENCY`), **Handling Instructions (`HX`)**, **Station of Origin**, **Place of Origin**, and UTC **Time/Date Filed**.
  3. Enter the addressee's details (or type their callsign and click **🔍 Lookup** to auto-fill Name, Address, City/State/ZIP, and Email).
  4. Type the message text (up to 25 words recommended). Press **`Ctrl+.`** to insert an **`X`** (xray period) word separator, or choose an official **ARL Numbered Text** (`ARL ONE`–`ARL SEVENTY`) from the dropdown. Notice the **Check** badge updates live and automatically adds the `ARL` prefix when an ARL numbered text is present.
  5. Enter the **Signature** and click **Save Radiogram** (or click **Save & Add Another** to immediately copy the next message in a string with `NR + 1`).

### How do I originate an ARRL Book of Messages (multiple recipients sharing the same text)?
- **Outcome:** Multiple individual radiograms are generated with sequential message numbers linked to a single ARRL Book, and you can copy the single-preamble ARRL Book transmission format with one click.
- **How to Achieve It:**
  1. Click **+ Book Message** in the top bar.
  2. Fill in the shared **Book Title**, **Precedence**, **HX**, **Station/Place of Origin**, **Message Text**, and **Signature**.
  3. Add two or more recipients (Name, Callsign, Address, City/State/ZIP, Phone, Email) and click **Create Book**.
  4. Select the created Book in the left **Booked Messages** filter and click **Copy Book Text** to copy the official single-preamble ARRL Book format (`NR 101-103 R ... BT ... BT ...`) to your clipboard.

### How do I generate an official `SVC` (Service Message) reply for an `HXC`, `HXD`, or `HXB` radiogram?
- **Outcome:** A pre-addressed `SVC` radiogram back to the Station of Origin is opened in the composer with official `ARL FORTY SEVEN` (delivered) or `ARL SIXTY SEVEN` (undeliverable) text pre-filled and word-counted.
- **How to Achieve It:**
  1. Select the radiogram in the queue to open it in the **Radiogram Detail** pane.
  2. Under **Service Message (`SVC`) Generator**, click the appropriate button:
     - **Delivered (`ARL FORTY SEVEN`)** — reports delivery date and UTC time (`HXC`).
     - **Relayed** — reports station and time relayed (`HXD`).
     - **Undeliverable (`ARL SIXTY SEVEN`)** — reports reason undeliverable.
     - **Cancelled (`HXB`)** — reports expiration of the `HXB` delivery window.
  3. Review or customize the pre-filled text and click **Save Radiogram**.

### How do I send a radiogram digitally over a LinBPQ Packet BBS or Winlink?
- **Outcome:** The radiogram is transmitted over Telnet to your LinBPQ/BPQ32 BBS (or staged in `W5CDN/shared/outbox/`), logged in the Handling Audit Log, and automatically marked **`RELAYED`**.
- **How to Achieve It:**
  1. Open **Preferences → Packet / Winlink**, enable **Packet BBS** and/or **Winlink**, choose **LinBPQ / BPQ32 Telnet** (or **Pat Winlink** / **Outbox Folder**), enter your BBS Host, Port, Username, and Password, and click **Test Digital Connection**.
  2. Select any radiogram in the list and click **📡 Send Digital**.
  3. Select **Packet BBS (`SP` / `ST`)** or **Winlink (`RMS:`)**, confirm the destination callsign/email and auto-generated NTS subject line (`<ZIP> <CITY STATE> <PREC> NR <NUM>`), and click **Send Digital Message**.

### How do I print official 1-Up or 2-Up ARRL Radiogram forms?
- **Outcome:** Official ARRL Radiogram grid sheets print (or save to PDF) via your OS print dialog, and a `PRINTED` event is recorded in each message's Handling Audit Log.
- **How to Achieve It:**
  1. Select a radiogram in the detail pane (or use batch print) and click **🖨 Print 1-Up** (full sheet) or **🖨 Print 2-Up** (two radiograms per page).
  2. Complete the print or **Save as PDF** in the native OS print dialog.

### How do I calculate my monthly SAR (Station Activity Report) and BPL (Brass Pounders League) points?
- **Outcome:** Displays your exact monthly traffic breakdown (**Originated**, **Received**, **Sent**, **Delivered**, **Total Handled**, and **BPL Points**) and whether you qualify for a BPL certificate/medallion.
- **How to Achieve It:**
  1. Click **📊 SAR / BPL** in the top bar.
  2. Pick the target month (`YYYY-MM`).
  3. Review the KPI cards and click **Copy SAR Summary** to paste directly into your monthly report to your Section Traffic Manager (STM).

### How do I customize the cockpit layout, switch themes, or update the application?
- **Outcome:** Your dock layout, theme, font scale, and backups are saved locally, and the app verifies and installs official GitHub Release updates safely.
- **How to Achieve It:**
  - **Rearrange or Resize Panels:** Press **`Alt+L`** (or click **Panels** in the top bar) to move **Traffic Queues** and **Radiogram Detail** across Left, Right, Top, or Bottom docks, drag the splitter bar between zones, or click **`▾`** on any panel header to collapse it.
  - **Change Theme & Fonts:** Open **Preferences → Appearance** (note the vertical scrollbar for smaller screens) and click any of the **9 cockpit themes** or drag the UI/Callsign font sliders.
  - **Backup & Self-Update:** Open **Preferences → Backup & Updates** to export/restore a `.zip` archive (`nts_traffic.db` + `radiograms/*.txt`) or click **Check for Updates → Install Update**.
