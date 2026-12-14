# W5CDN NTS Traffic Manager — Reusable Manual UI & QA Test Plan

Use this test plan for every release candidate (`v0.2.0+`). Copy a fresh checklist per release or track each section directly in the release validation GitHub Issue.

> **Living Document Policy:** Whenever a pull request adds, changes, or removes UI workflows, modals, hotkeys, themes, print layouts, digital routing, cross-app suite integrations, or installation modes, update this file in the same PR so manual QA stays in sync with the codebase.

---

## Test Run Metadata

| Field | Value |
| :--- | :--- |
| **Release / Tag Tested** | `v0.2.0` (`w5cdn-suite-core` `v0.6.0`) |
| **Tester Callsign & Name** | |
| **Date (UTC)** | |
| **OS & Version** | *(e.g. Windows 11 24H2 / Ubuntu 24.04)* |
| **Install Mode(s)** | `[ ] Standalone Windows .exe` `[ ] Standalone Linux .AppImage` `[ ] Git + start.bat` `[ ] Git + start.sh` |
| **Display / Scale** | *(e.g. 1920×1080 @ 125%)* |
| **Overall Result** | `[ ] PASS` `[ ] PASS WITH MINOR ISSUES` `[ ] BLOCKED` |

> [!TIP]
> Keep Electron DevTools (`Ctrl+Shift+I` → **Console** tab) open during at least one full pass. Any uncaught JavaScript error or failed IPC handler is an automatic test failure.

---

## Pre-Flight — Installation, Single-Instance Lock, Window State & Clean Shutdown

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **PF-01** | Fresh Install & First Launch | Launch **W5CDN NTS Traffic Manager** (`W5CDN NTS Traffic Manager.exe` / `start.bat` / `./start.sh`). | App window opens with title **W5CDN NTS Traffic Manager**, custom icon, traffic queues visible, and `nts_traffic.db` created in `%APPDATA%\W5CDN\NTS` (or `~/.config/W5CDN/NTS`). Zero console errors. | `[ ]` |
| **PF-02** | Single-Instance Lock | While **W5CDN NTS Traffic Manager** is running (and minimized), launch a second instance via shortcut or `start.bat`. | Second instance exits immediately and restores + focuses the existing **W5CDN NTS Traffic Manager** window instead of opening a duplicate window. | `[ ]` |
| **PF-03** | Window Size, Position & Maximize Persistence | Resize and move the window (or maximize it), close the app, and relaunch. | `window-state.json` is written atomically and the app reopens at the exact saved dimensions, coordinates, or maximized state. | `[ ]` |
| **PF-04** | Linux Desktop Menu Entry *(Linux only)* | Run `./scripts/install_linux_desktop.sh`. | Installs `~/.local/share/applications/w5cdn-nts-traffic.desktop` with LF line endings and launches cleanly from the desktop menu. | `[ ]` |
| **PF-05** | Clean Window Exit | Close the app window normally and wait 5 seconds. Check Task Manager / `ps`. | Electron app closes SQLite cleanly and exits with no orphaned background process. | `[ ]` |

---

## Suite 0 — W5CDN Cross-App Suite Integration (`W5CDN/shared/`)

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **STE-01** | Left-Rail Tool Launcher Visibility (`#suiteAppSwitcher`) | Inspect the left rail (just above Panels/Prefs) when at least 1 sibling app (**RadioPlanner** or **Net Logger**) is installed vs when 0 sibling apps exist. | `#suiteAppSwitcher` displays rail buttons **only** for installed sibling apps (`Planner`, `Logger`). Missing apps are never shown; if 0 sibling apps exist, the section is completely hidden. No suite switcher appears in the top bar. | `[ ]` |
| **STE-02** | Cross-App Launch via Left Rail | Click **Planner** and **Logger** in the left rail just above Panels/Prefs. | Sibling W5CDN app launches (or focuses if already open) and a confirmation toast is displayed. | `[ ]` |
| **STE-03** | Shared Suite Preferences (`W5CDN/shared/config.txt`) | Open **Preferences → Station & Defaults**. Modify Group 1 settings (**Station Callsign**, **Operator Name**, **Default Place of Origin / QTH**, **Home Grid**, **Home County/State**, **Lookup Cache TTL**) and Group 2 settings (**Starting Auto NR**, **Default Precedence**, **Default Handling HX**, **Default Print Layout**, **Auto-Sync Interval**). Save. | Values are written atomically to `W5CDN/shared/config.txt` and immediately reflected when opening **Net Logger** or **RadioPlanner**. | `[ ]` |
| **STE-04** | Shared Offline Callsign Lookup Cache (`operators-cache.json`) | Look up an addressee callsign (e.g. `W1AW`) in the Radiogram Composer, then switch to **Net Logger** or **RadioPlanner** offline and look up `W1AW`. | `W5CDN/shared/operators-cache.json` is updated atomically (with TTL/max-entry pruning) and sibling apps resolve the operator immediately offline. | `[ ]` |
| **STE-05** | Bidirectional Shared Radiogram Folder Auto-Sync | Create or edit a radiogram `.txt` file in `W5CDN/shared/radiograms/` (or create one from **W5CDN Net Logger**). Wait for the configured Auto-Sync interval (or click **↻ Sync Shared Folder**). | **W5CDN NTS Traffic Manager** automatically imports and displays the radiogram in the active queue without SQLite locking conflicts. | `[ ]` |

---

## Suite 1 — ARRL Radiogram Composer, Check Word Count & HX Flags

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **CMP-01** | New Radiogram Composer (`Ctrl+N`) | Press `Ctrl+N` (or click **+ New Radiogram**). Verify auto-assigned `NR`, default Precedence, default `HX`, Station of Origin, Place of Origin, Time Filed (`UTC`), and Date Filed. | All preamble defaults pre-populate from Preferences; focus lands in the composer ready for rapid keyboard entry. | `[ ]` |
| **CMP-02** | Quick HX Chips & Shorthand Normalization | Click quick HX chips (`HXA`, `HXB24`, `HXC`, `HXD`, `HXE`, `HXG`) or type lowercase shorthand (`c g b48`). | Shorthand normalizes automatically to `HXC HXG HXB48`; `HXB` expiration timestamp and `SVC Required` flag compute automatically. | `[ ]` |
| **CMP-03** | ARL Numbered Text Picker & Live Check Counter | Type a message body, press `Ctrl+.` to insert an `X` break, and select an ARL code (e.g. `ARL FIFTY`) from the ARL Picker. | Live Check badge updates word count in real time and automatically prefixes `ARL` (e.g. `ARL 8`) whenever an ARL numbered text is present. | `[ ]` |
| **CMP-04** | Addressee Callsign Lookup | Enter a callsign in the Addressee Callsign field and click **🔍 Lookup**. | Addressee Name, Street Address, City/State/ZIP, and Email populate from QRZ XML (or Callook.info / shared cache). | `[ ]` |
| **CMP-05** | `Save & Add Another` Rapid Copy Workflow | Click **Save & Add Another** when logging multiple messages from a transmitting station. | Current radiogram saves to SQLite and `W5CDN/shared/radiograms/`, and the composer immediately resets with `NR + 1` ready for the next message. | `[ ]` |

---

## Suite 2 — Traffic Queues, Handling Log & `SVC` Service Messages

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **QUE-01** | Action-Driven Queue Filtering | Switch across **Needs Action**, **Ready for Relay**, **Follow-Up (HXC/HXD/HXB)**, **Booked Messages**, **Archive**, and **All Messages**; search via `Ctrl+K`. | Queue counts in the left dock and filtered message rows update accurately. | `[ ]` |
| **QUE-02** | Relay, Delivery & Handling Audit Log | Select a radiogram in the right detail pane, update status from `LISTED` → `RELAYED` or `DELIVERED` with receiving station callsign and mode, and inspect the **Handling Audit Log**. | Status badge and queue counts update immediately; chronological Handling Audit Log records `CREATED`, `UPDATED`, `RELAYED`/`DELIVERED`, and `PRINTED` events. | `[ ]` |
| **QUE-03** | One-Click `SVC` Service Message Drafts | On a radiogram with `HXC`, `HXD`, or `HXB`, click **Generate SVC Reply** (`Delivered — ARL FORTY SEVEN`, `Relayed`, `Undeliverable — ARL SIXTY SEVEN`, or `Cancelled HXB`). | Composer opens a pre-addressed `SVC` radiogram back to the Station of Origin with the official ARRL `ARL FORTY SEVEN` / `ARL SIXTY SEVEN` text pre-filled. | `[ ]` |

---

## Suite 3 — ARRL Book Messages & Monthly SAR / BPL Tally

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **BOK-01** | Create ARRL Book of Messages | Click **+ Book Message**, enter shared preamble, message text, and signature, add 3 recipients, and save. | 3 individual radiograms are created with sequential message numbers linked to the Book ID, and each syncs to `W5CDN/shared/radiograms/`. | `[ ]` |
| **BOK-02** | Copy Official ARRL Book Transmission Text | Select a Book in the left dock and click **Copy Book Text**. | Clipboard receives the single-preamble ARRL Book format (`NR 101-103 R ... BT ... BT ...`) followed by numbered recipient blocks. | `[ ]` |
| **SAR-01** | Monthly SAR & BPL Tally Modal | Click **📊 SAR / BPL** in the top bar and select the current `YYYY-MM` month. | Displays accurate counts for **Originated**, **Received**, **Sent**, **Delivered**, **Total Handled**, and **BPL Points** (with 500-handled / 100-originated+delivered BPL medallion progress). | `[ ]` |

---

## Suite 4 — Printing (1-Up / 2-Up) & Digital Delivery (LinBPQ / Pat / Outbox)

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **PRT-01** | 1-Up & 2-Up Official ARRL Radiogram Print | Select 1 or 2 radiograms and click **🖨 Print** (test both `1-Up Full Sheet` and `2-Up Compact Sheet`). | Native OS print dialog opens with official ARRL Radiogram grid layout; printing records a `PRINTED` entry in the Handling Audit Log. | `[ ]` |
| **DIG-01** | Digital Routing Setup & Connection Test | Open **Preferences → Packet / Winlink**, configure **LinBPQ Telnet**, **Pat Winlink**, or **Outbox Folder**, and click **Test Digital Connection**. | Displays green success status (or clear error message); Pat URLs are sanitized via `sanitizeHttpUrl` before probing. | `[ ]` |
| **DIG-02** | Push Radiogram via Packet BBS / Winlink | Open a radiogram, click **📡 Send Digital**, choose **Packet BBS (`SP`/`ST`)** or **Winlink (`RMS:`)**, verify auto-formatted NTS BBS subject (`<ZIP> <CITY STATE> <PREC> NR <NUM>`), and send. | Message transmits via LinBPQ Telnet or stages in `W5CDN/shared/outbox/`, and radiogram status updates to `RELAYED`. | `[ ]` |

---

## Suite 5 — Cockpit UI, Dock Resizers, Themes, Scrollable Preferences & Self-Updater

| ID | Scenario | Steps | Expected Result | Status |
| :---: | :--- | :--- | :--- | :---: |
| **DOCK-01** | 4-Zone Dock Layout, Resizers & Collapse | Open **Panels** (`Alt+L`), move **Traffic Queues** and **Radiogram Detail** across Left/Right/Top/Bottom docks, drag dock resizer handles, and test panel collapse (`▾`) buttons. | Panels dock, resize, and collapse smoothly; layout persists across restarts. | `[ ]` |
| **THM-01** | All 9 Cockpit Themes & Scrollable Preferences | Open **Preferences** on a `1024×680` window, verify the vertical scrollbar scrolls smoothly across all tabs, and switch through all 9 themes and font size sliders (`11–22px` UI, `12–26px` Callsign). | Every theme and font scale renders cleanly without clipping or hidden footer buttons. | `[ ]` |
| **A11Y-01** | Keyboard Shortcuts Modal (`?` / `F1`) | Press `?` or `F1` outside input fields; press `Esc` to close. | Keyboard Shortcuts modal opens listing all hotkeys (`Ctrl+N`, `Ctrl+.`, `Ctrl+K`, `Alt+L`, `?`, `Esc`) and closes cleanly on `Esc`. | `[ ]` |
| **BAK-01** | ZIP / SQLite Backup & Restore | In **Preferences → Backup & Updates**, click **Export Backup (.zip)**, modify or delete a radiogram, then click **Restore Backup**. | Restores `nts_traffic.db` and `radiograms/*.txt` cleanly with zip-slip/zip-bomb protection. | `[ ]` |
| **UPD-01** | Self-Updater Check & Install | In **Preferences → Backup & Updates**, click **Check for Updates** (and **Install Update** when a newer release exists). | Verifies `SHA256SUMS.txt`, creates `nts_traffic.pre_update.bak`, and launches the update installer or fast-forwards Git cleanly. | `[ ]` |

---

## Suite Summary Sign-Off

| Suite | Passed | Failed | Blocked | Notes / Issue #s |
| :--- | :---: | :---: | :---: | :--- |
| Pre-Flight (`PF-01`–`PF-05`) | | | | |
| 0. Cross-App Suite Integration (`STE-01`–`STE-05`) | | | | |
| 1. Radiogram Composer & Check (`CMP-01`–`CMP-05`) | | | | |
| 2. Traffic Queues & SVC (`QUE-01`–`QUE-03`) | | | | |
| 3. Book Messages & SAR/BPL (`BOK-01`–`SAR-01`) | | | | |
| 4. Printing & Digital Delivery (`PRT-01`–`DIG-02`) | | | | |
| 5. Cockpit UI, Themes, Backup & Updater (`DOCK-01`–`UPD-01`) | | | | |
