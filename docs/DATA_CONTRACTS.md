# W5CDN Amateur Radio Desktop Suite — Cross-App Data Contracts & DTO Specification

**Copyright (C) 2026 Eden Blackfoot-Hare (Eden Hare), W5CDN. All rights reserved.**  
**License:** `GPL-3.0-only`

This document defines the canonical data structures, file schemas, and Main-to-Renderer IPC/API Data Transfer Object (DTO) contracts enforced across the **W5CDN Amateur Radio Desktop Suite**:

- **[w5cdn-suite-core](https://github.com/edenhare/w5cdn-suite-core)** (`src/contracts.ts`, `src/suitePreferences.ts`, `src/arrl.ts`, `src/lookup.ts`, `src/suiteLauncher.ts`, `src/windowState.ts`)
- **[w5cdn-nts-traffic](https://github.com/edenhare/w5cdn-nts-traffic)** (`src/shared/types.ts`, `src/main/ipc.ts`)
- **[w5cdn-net-logger](https://github.com/edenhare/w5cdn-net-logger)** (`src/electron/shared/types.ts`, `src/electron/main/router.ts`)
- **[w5cdn-radio-planner](https://github.com/edenhare/w5cdn-radio-planner)** (`src/electron/shared/types.ts`, `src/electron/main/router.ts`)

---

## 1. Shared Cross-App File Contracts (`<AppData>/W5CDN/shared/`)

All cross-app files are written atomically via `writeFileAtomicSync()` (`tmp` write + atomic rename) to prevent partial reads when multiple suite apps are open simultaneously.

### 1.1 Shared Station & Suite Preferences (`W5CDN/shared/config.txt`)
- **Contract Type**: `SuiteSharedPreferences` (`w5cdn-suite-core/src/suitePreferences.ts`)
- **Runtime Validator**: `validateSharedSuitePreferencesContract(raw)` (`w5cdn-suite-core/src/contracts.ts`)
- **Format**: UTF-8 `KEY=VALUE` lines with `#` comments, partitioned into 4 explicit scope groups:

| Key | Type | Default | Scope (`SuitePreferencesScope`) | Description |
| :--- | :--- | :--- | :--- | :--- |
| `OPERATOR_CALL` | `string` | `"W5CDN"` | `all` | Station/NCS amateur callsign |
| `OPERATOR_NAME` | `string` | `""` | `all` | Operator full name or handle |
| `OPERATOR_QTH` | `string` | `"TYLER, TX"` | `all` | Default city/state place of origin |
| `HOME_GRID` | `string` | `"EM22"` | `all` | 4- or 6-character Maidenhead grid square |
| `HOME_COUNTY` | `string` | `"Smith"` | `all` | Default Skywarn / NWS county |
| `HOME_STATE` | `string` | `"TX"` | `all` | 2-letter US state or territory code |
| `LOOKUP_CACHE_TTL_DAYS` | `number` | `30` | `all` | Offline callsign cache retention (`1`–`365` days) |
| `QRZ_USER` | `string` | `""` | `all` | Optional QRZ.com XML username (passwords stay in app-local storage) |
| `NTS_START_MSG_NUMBER` | `number` | `1` | `nts_and_net_logger` | Starting auto-assigned ARRL Radiogram `NR` |
| `NTS_DEFAULT_PRECEDENCE` | `"R" \| "W" \| "P" \| "EMERGENCY"` | `"R"` | `nts_and_net_logger` | Default ARRL Radiogram precedence |
| `NTS_DEFAULT_HX` | `string` | `""` | `nts_and_net_logger` | Default handling instruction (`HXA`–`HXG`) |
| `NTS_DEFAULT_PRINT_LAYOUT` | `"1up" \| "2up"` | `"1up"` | `nts_and_net_logger` | Default printable radiogram sheet layout |
| `NTS_AUTO_SYNC_INTERVAL_SEC` | `number` | `30` | `nts_and_net_logger` | Shared radiogram folder background poll interval (`0` = off, `5`–`3600` sec) |

---

### 1.2 Shared Offline Operator Lookup Cache (`W5CDN/shared/operators-cache.json`)
- **Contract Type**: `CallsignLookupResult` (`w5cdn-suite-core/src/lookup.ts`)
- **Runtime Validator**: `validateSharedOperatorCacheContract(raw)` (`w5cdn-suite-core/src/contracts.ts`)
- **Pruning Policy**: Automatically enforces `ttlDays` (default `30` days) and `maxEntries` (default `5000` most-recent callsigns).

---

### 1.3 Shared Installed-Application Registry (`W5CDN/shared/suite-apps.json`)
- **Contract Type**: `SuiteAppRegistryEntry` & `SuiteAppDiscoveryResult` (`w5cdn-suite-core/src/suiteLauncher.ts`)
- **Runtime Validator**: `validateSuiteAppRegistryContract(raw)` (`w5cdn-suite-core/src/contracts.ts`)
- **Valid `SuiteAppId` Values**: `"Net-Logger" | "NTS" | "RadioPlanner"`

---

### 1.4 Shared ARRL Radiogram Text Files (`W5CDN/shared/radiograms/*.txt`)
- **Contract Type**: `ArrlRadiogramData` (`w5cdn-suite-core/src/arrl.ts`)
- **Runtime Validator**: `validateArrlRadiogramContract(raw)` (`w5cdn-suite-core/src/contracts.ts`)
- **Parser / Formatter**: `parseArrlRadiogramText(rawText)` / `formatArrlRadiogramText(rg)`

---

## 2. Main-to-Renderer IPC DTO Contracts (`w5cdn-nts-traffic`)

All Electron IPC handlers in [src/main/ipc.ts](file:///C:/Users/edenb/Development/w5cdn-nts-traffic/src/main/ipc.ts) enforce strict TypeScript interfaces defined in [src/shared/types.ts](file:///C:/Users/edenb/Development/w5cdn-nts-traffic/src/shared/types.ts):

- **`SettingsState` & `SettingsUpdatePatch`**: Typed station profile, appearance, digital routing, and shared folder settings.
- **`RadiogramRecord`, `RadiogramInput`, `QueueCounts`, `HandlingLogEntry`**: Typed ARRL radiogram records and audit log entries.
- **`BookRecord`, `BookCreateInput`, `MonthlySarStats`**: Typed book traffic and ARRL Monthly Station Activity Report (SAR / BPL) statistics.
- **`DigitalPushResultContract`, `UpdateCheckResult`, `SuiteAppDiscoveryResult`**: Typed outbound digital dispatch, self-updater, and Smart Suite App Switcher contracts.
