# W5CDN NTS Traffic Manager (`v0.2.0`) — User Guide & How-To Reference

See also: [**System Architecture & Editable draw.io Diagram (`docs/ARCHITECTURE.md`)**](ARCHITECTURE.md) • [**Manual UI & Release QA Test Plan (`docs/MANUAL_UI_TEST_PLAN.md`)**](MANUAL_UI_TEST_PLAN.md)

![W5CDN NTS Traffic Manager Architecture Diagram](architecture.png)

---

## 1. Application Overview & Suite Inter-Relationships

**W5CDN NTS Traffic Manager** is a dedicated desktop studio for **ARRL National Traffic System (NTS)** message origination, relay, delivery, book traffic, 1-Up/2-Up form printing, LinBPQ/Winlink digital transmission, and Monthly SAR/BPL reporting.

### How It Connects With Other W5CDN Applications
- **Live Radiogram Sync with [W5CDN Net Logger](https://github.com/edenhare/w5cdn-net-logger)**: Both apps share `%APPDATA%\W5CDN\shared\radiograms\`. Radiograms logged during an active net in **Net Logger** appear automatically in **NTS Traffic Manager**'s queues via background auto-sync (`auto_sync_interval_sec`), and status updates (`RELAYED`, `DELIVERED`) made in **NTS Traffic Manager** sync back to **Net Logger**.
- **Shared Station Profile (`W5CDN/shared/config.txt`)**: Preferences are grouped clearly into **Group 1 (`ALL 3 APPS`)** and **Group 2 (`NTS Traffic Manager • Net Logger Radiograms`)** so your callsign, QTH, grid square, starting message number, default precedence/HX, and print layout stay synchronized across the suite.
- **Shared Offline Callsign Cache (`W5CDN/shared/operators-cache.json`)**: Any operator looked up in **Net Logger**, **RadioPlanner**, or **NTS Traffic Manager** is cached in `W5CDN/shared/operators-cache.json` for offline addressee lookup.
- **Left-Rail Tool Launcher (`#suiteAppSwitcher`)**: Click **`Planner`** or **`Logger`** in the left rail (just above Panels/Prefs) to launch or focus installed sibling apps.

---

## 2. "How Do I ..." — Step-by-Step Operator Guide

### How do I compose and save a new ARRL Radiogram?
- **Outcome:** Creates an official ARRL Radiogram with a verified word count (`CHECK`), saves it to `nts_traffic.db`, records a `CREATED` entry in the Handling Audit Log, and writes `NR_<num>_<origin>_<id>.txt` to `W5CDN/shared/radiograms/`.
- **How to Achieve It:**
  1. Press **`Ctrl+N`** (or click **+ New Radiogram**).
  2. Confirm the auto-populated **Message Number (`NR`)**, **Precedence** (`R`, `W`, `P`, `EMERGENCY`), **Handling (`HX`)**, **Station of Origin**, **Place of Origin**, and UTC **Time/Date Filed**.
  3. Enter the addressee's **Name**, **Callsign** (click **🔍 Lookup** to auto-fill from QRZ/Callook/shared cache), **Street Address**, **City/State/ZIP**, **Phone**, and **Email**.
  4. Type the **Message Text** in uppercase. Press **`Ctrl+.`** to insert an **`X`** period separator, or select an **ARL Numbered Text** (`ARL ONE`–`ARL SEVENTY`) from the dropdown. The live **Check** counter automatically prefixes `ARL` whenever an ARL numbered phrase is used.
  5. Enter the **Signature** and click **Save Radiogram** (or click **Save & Add Another** to immediately log the next message with `NR + 1`).

### How do I send the same radiogram text to multiple recipients as an ARRL Book?
- **Outcome:** Creates sequential individual radiograms linked to a single ARRL Book and formats the official single-preamble ARRL Book transmission text (`NR 101-103 R ... BT ... BT ...`) for on-air reading or digital relay.
- **How to Achieve It:**
  1. Click **+ Book Message** in the top bar.
  2. Enter the shared preamble, **Message Text**, and **Signature**.
  3. Add two or more recipients using **+ Add Recipient** and click **Create Book**.
  4. Select the Book under **Booked Messages** in the left dock and click **Copy Book Text**.

### How do I track relay or delivery and generate an `SVC` service message back to the originating station?
- **Outcome:** Updates the radiogram's queue status (`RELAYED` or `DELIVERED`), logs the station/time in the Handling Audit Log, and drafts an official `ARL FORTY SEVEN` or `ARL SIXTY SEVEN` service reply.
- **How to Achieve It:**
  1. Select the radiogram in the queue list to open it in the right **Radiogram Detail** pane.
  2. Record **Sent To / Sent At (UTC)** or **Delivered At / Delivery Notes** and set Status to **`RELAYED`** or **`DELIVERED`**.
  3. To send a service reply (`HXC` / `HXD` / `HXB`), click **Delivered (`ARL FORTY SEVEN`)**, **Relayed**, **Undeliverable (`ARL SIXTY SEVEN`)**, or **Cancelled (`HXB`)** in the **Service Message (`SVC`) Generator** card and click **Save Radiogram**.

### How do I push a radiogram over a LinBPQ Packet BBS, Pat Winlink, or Outbox folder?
- **Outcome:** Transmits the formatted ARRL Radiogram over Telnet to your LinBPQ/BPQ32 BBS (or stages it in `W5CDN/shared/outbox/`) and marks the message **`RELAYED`**.
- **How to Achieve It:**
  1. Open **Preferences → Packet / Winlink**, configure your **LinBPQ Host, Port, Username, and Password** (or **Pat Web UI URL** / **Outbox Folder**), and click **Test Digital Connection**.
  2. Select a radiogram and click **📡 Send Digital**.
  3. Choose **Packet BBS (`SP` / `ST`)** or **Winlink (`RMS:`)**, verify the auto-built NTS BBS subject (`<ZIP> <CITY STATE> <PREC> NR <NUM>`), and click **Send Digital Message**.

### How do I print official 1-Up or 2-Up ARRL Radiogram sheets?
- **Outcome:** Prints (or saves to PDF) official ARRL Radiogram forms and logs a `PRINTED` event in the Handling Audit Log.
- **How to Achieve It:**
  1. Select a radiogram and click **🖨 Print 1-Up** (full page) or **🖨 Print 2-Up** (compact half-page).
  2. Choose your printer or **Save as PDF** in the native OS print dialog.

### How do I view my Monthly SAR (Station Activity Report) and BPL (Brass Pounders League) points?
- **Outcome:** Calculates **Originated**, **Received**, **Sent**, **Delivered**, **Total Handled**, and **BPL Points** for any month.
- **How to Achieve It:**
  1. Click **📊 SAR / BPL** in the top bar and select the month (`YYYY-MM`).
  2. Click **Copy SAR Summary** to paste your traffic totals into an email or radiogram to your Section Traffic Manager.
