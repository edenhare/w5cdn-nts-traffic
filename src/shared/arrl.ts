/**
 * @file src/shared/arrl.ts — Re-exported ARRL Radiogram formatting, check calculation, and Service Message (SVC) draft helpers.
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
export {
  ARL_TEXTS,
  type ArlTextItem,
  type HxFlags,
  buildPrintableHtml,
  buildServiceMessageDraft,
  computeArrlCheck,
  computeHxbExpiryIso,
  currentUtcCompact,
  currentUtcDateShort,
  formatArrlBookText,
  formatArrlRadiogramText,
  normalizeArrlHx,
  parseArrlRadiogramFileText,
  parseHxFlags,
  utcNowIso,
  wrapArrlWords,
} from "w5cdn-suite-core";
