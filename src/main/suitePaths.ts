/**
 * @file src/main/suitePaths.ts — NTS Traffic Manager unified W5CDN/data path resolution, non-destructive legacy migration, and shared config.txt synchronization.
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
import {
  type SuitePaths as CoreSuitePaths,
  getDefaultOsAppDataDir,
  loadConfigFile,
  parseConfigText,
} from "w5cdn-suite-core";

export { getDefaultOsAppDataDir, loadConfigFile, parseConfigText };

export interface SuitePaths extends CoreSuitePaths {
  cacheDir: string;
  legacyRadiogramsDirs: string[];
}

const SHARED_FILES = [
  "config.txt",
  "qrz-credentials.json",
  "digital-routing.json",
  "operators-cache.json",
  "installed-apps.json",
];

function copyFileIfMissing(src: string, dest: string): boolean {
  if (!fs.existsSync(src) || fs.existsSync(dest)) return false;
  try {
    if (!fs.statSync(src).isFile()) return false;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return true;
  } catch {
    return false;
  }
}

function copyDirFilesIfMissing(srcDir: string, destDir: string): number {
  if (!fs.existsSync(srcDir)) return 0;
  let copied = 0;
  try {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (copyFileIfMissing(path.join(srcDir, entry.name), path.join(destDir, entry.name))) {
        copied += 1;
      }
    }
  } catch {
    // non-fatal
  }
  return copied;
}

/**
 * Resolves unified W5CDN/data paths for NTS Traffic Manager, separating user data from Electron cache
 * and non-destructively copying any legacy database/shared files if the new target does not yet exist.
 */
export function resolveSuitePaths(
  osAppDataDir = getDefaultOsAppDataDir(),
  env: Record<string, string | undefined> = process.env
): SuitePaths {
  const suiteRoot = env.W5CDN_SUITE_DIR
    ? path.resolve(env.W5CDN_SUITE_DIR)
    : path.join(path.resolve(osAppDataDir), "W5CDN");

  const explicitDataDir = env.NTS_TRAFFIC_DATA_DIR?.trim();
  if (explicitDataDir) {
    const appDataDir = path.resolve(explicitDataDir);
    const sharedDir = path.join(appDataDir, "shared");
    const sharedRadiogramsDir = env.RADIOGRAMS_DIR
      ? path.resolve(env.RADIOGRAMS_DIR)
      : path.join(appDataDir, "radiograms");
    const sharedOutboxDir = env.OUTBOX_DIR
      ? path.resolve(env.OUTBOX_DIR)
      : path.join(appDataDir, "outbox");
    return {
      suiteRoot,
      sharedDir,
      sharedRadiogramsDir,
      sharedOutboxDir,
      sharedConfigPath: path.join(sharedDir, "config.txt"),
      appDataDir,
      dbPath: path.join(appDataDir, "nts_traffic.db"),
      cacheDir: appDataDir,
      legacyRadiogramsDirs: [],
    };
  }

  const appDataDir = path.join(suiteRoot, "data");
  const sharedDir = path.join(appDataDir, "shared");
  const cacheDir = path.join(suiteRoot, "cache", "NTS");
  const dbPath = path.join(appDataDir, "nts_traffic.db");
  const sharedRadiogramsDir = env.RADIOGRAMS_DIR
    ? path.resolve(env.RADIOGRAMS_DIR)
    : path.join(sharedDir, "radiograms");
  const sharedOutboxDir = env.OUTBOX_DIR
    ? path.resolve(env.OUTBOX_DIR)
    : path.join(sharedDir, "outbox");

  const legacySharedDir = path.join(suiteRoot, "shared");
  const legacyAppDirs = [
    path.join(suiteRoot, "NTS"),
    path.join(suiteRoot, "nts-traffic"),
    path.join(path.resolve(osAppDataDir), "w5cdn-nts-traffic"),
  ];

  // Non-destructive legacy copy-migration into W5CDN/data
  if (fs.existsSync(legacySharedDir) || legacyAppDirs.some((d) => fs.existsSync(d))) {
    fs.mkdirSync(appDataDir, { recursive: true });
    fs.mkdirSync(sharedRadiogramsDir, { recursive: true });
    fs.mkdirSync(sharedOutboxDir, { recursive: true });
    for (const fname of SHARED_FILES) {
      copyFileIfMissing(path.join(legacySharedDir, fname), path.join(sharedDir, fname));
    }
    copyDirFilesIfMissing(path.join(legacySharedDir, "radiograms"), sharedRadiogramsDir);
    copyDirFilesIfMissing(path.join(legacySharedDir, "outbox"), sharedOutboxDir);
    for (const legacyDir of legacyAppDirs) {
      if (copyFileIfMissing(path.join(legacyDir, "nts_traffic.db"), dbPath)) {
        break;
      }
    }
    for (const legacyDir of legacyAppDirs) {
      copyDirFilesIfMissing(path.join(legacyDir, "radiograms"), sharedRadiogramsDir);
      copyDirFilesIfMissing(path.join(legacyDir, "outbox"), sharedOutboxDir);
    }
  }

  return {
    suiteRoot,
    sharedDir,
    sharedRadiogramsDir,
    sharedOutboxDir,
    sharedConfigPath: path.join(sharedDir, "config.txt"),
    appDataDir,
    dbPath,
    cacheDir,
    legacyRadiogramsDirs: [
      path.join(legacySharedDir, "radiograms"),
      ...legacyAppDirs.map((d) => path.join(d, "radiograms")),
    ],
  };
}
