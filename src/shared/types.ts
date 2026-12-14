/**
 * @file src/shared/types.ts — Shared TypeScript interfaces, DTOs, and domain models used across main and renderer layers.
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
export type {
  BpqNtsType,
  CallsignLookupResult,
  DigitalMethod,
  DigitalPushRequest,
  DigitalPushResult,
  DigitalRoutingSettings,
  DigitalTestResult,
  DockPosition,
  InstallMode,
  MonoFontId,
  NtsPrintLayout,
  PanelLayoutEntry,
  RadiogramDirection,
  RadiogramPrecedence,
  RadiogramStatus,
  SuitePreferenceGroupMeta,
  SuiteSharedPreferences,
  SvcTemplateKind,
  ThemeId,
  UiFontId,
  UpdateCheckResult,
} from "w5cdn-suite-core";

import type {
  DigitalRoutingSettings,
  MonoFontId,
  NtsPrintLayout,
  PanelLayoutEntry,
  RadiogramDirection,
  RadiogramPrecedence,
  RadiogramStatus,
  SuitePreferenceGroupMeta,
  ThemeId,
  UiFontId,
} from "w5cdn-suite-core";

/**
 * Data contract and TypeScript shape for queue view.
 */
export type QueueView =
  | "needs_action"
  | "ready_relay"
  | "followup"
  | "archive"
  | "all";

/**
 * Data contract and TypeScript shape for radiogram.
 */
export interface Radiogram {
  id: number;
  book_id: number | null;
  net_name: string;
  msg_number: string;
  precedence: RadiogramPrecedence;
  hx: string;
  station_of_origin: string;
  check_text: string;
  place_of_origin: string;
  time_filed: string;
  date_filed: string;
  to_name: string;
  to_callsign: string;
  to_address: string;
  to_city_state_zip: string;
  to_phone: string;
  to_email: string;
  message_text: string;
  signature: string;
  direction: RadiogramDirection;
  status: RadiogramStatus;
  received_from: string;
  received_at: string;
  received_mode: string;
  sent_to: string;
  sent_at: string;
  sent_mode: string;
  delivered_at: string;
  delivery_method: string;
  delivery_notes: string;
  svc_required: boolean;
  svc_sent_at: string;
  hxb_expires_at: string;
  file_path: string;
  created_at: string;
  updated_at: string;
}

/**
 * Data contract and TypeScript shape for radiogram input.
 */
export interface RadiogramInput {
  id?: number;
  book_id?: number | null;
  net_name?: string;
  msg_number?: string;
  precedence?: RadiogramPrecedence;
  hx?: string;
  station_of_origin?: string;
  place_of_origin?: string;
  time_filed?: string;
  date_filed?: string;
  to_name?: string;
  to_callsign?: string;
  to_address?: string;
  to_city_state_zip?: string;
  to_phone?: string;
  to_email?: string;
  message_text?: string;
  signature?: string;
  direction?: RadiogramDirection;
  status?: RadiogramStatus;
  received_from?: string;
  received_at?: string;
  received_mode?: string;
  sent_to?: string;
  sent_at?: string;
  sent_mode?: string;
  delivered_at?: string;
  delivery_method?: string;
  delivery_notes?: string;
  svc_sent_at?: string;
}

/**
 * Data contract and TypeScript shape for book addressee input.
 */
export interface BookAddresseeInput {
  msg_number?: string;
  to_name: string;
  to_callsign?: string;
  to_address?: string;
  to_city_state_zip?: string;
  to_phone?: string;
  to_email?: string;
}

/**
 * Data contract and TypeScript shape for book create input.
 */
export interface BookCreateInput {
  title: string;
  net_name?: string;
  precedence?: RadiogramPrecedence;
  hx?: string;
  station_of_origin?: string;
  place_of_origin?: string;
  time_filed?: string;
  date_filed?: string;
  message_text: string;
  signature?: string;
  direction?: RadiogramDirection;
  received_from?: string;
  received_at?: string;
  start_number?: number;
  addressees: BookAddresseeInput[];
}

/**
 * Data contract and TypeScript shape for radiogram book.
 */
export interface RadiogramBook {
  id: number;
  title: string;
  precedence: RadiogramPrecedence;
  hx: string;
  station_of_origin: string;
  place_of_origin: string;
  time_filed: string;
  date_filed: string;
  message_text: string;
  signature: string;
  created_at: string;
  member_count: number;
  delivered_count: number;
  relayed_count: number;
}

/**
 * Data contract and TypeScript shape for handling log entry.
 */
export interface HandlingLogEntry {
  id: number;
  radiogram_id: number;
  action: string;
  counterparty: string;
  mode: string;
  timestamp_utc: string;
  notes: string;
}

/**
 * Data contract and TypeScript shape for operator cache entry.
 */
export interface OperatorCacheEntry {
  callsign: string;
  name: string;
  address: string;
  city_state_zip: string;
  qth: string;
  grid: string;
  email: string;
  source: string;
  cached_at: string;
}

export type QrzVerificationStatus = "verified" | "invalid" | "unverified";

/**
 * Data contract and TypeScript shape for app settings.
 */
export interface AppSettings {
  app_version: string;
  install_mode: string;
  data_dir: string;
  operator_call: string;
  operator_name: string;
  operator_qth: string;
  home_grid: string;
  home_county: string;
  home_state: string;
  lookup_cache_ttl_days: number;
  radiograms_dir: string;
  theme: ThemeId;
  ui_font: UiFontId;
  mono_font: MonoFontId;
  font_size: number;
  callsign_size: number;
  panel_layout: Record<string, PanelLayoutEntry>;
  default_precedence: RadiogramPrecedence;
  default_hx: string;
  default_print_layout: NtsPrintLayout;
  auto_sync_interval_sec: number;
  next_msg_number: number;
  qrz_user: string;
  qrz_pass_set: boolean;
  qrz_configured: boolean;
  qrz_status: QrzVerificationStatus;
  qrz_verified: boolean;
  digital: DigitalRoutingSettings;
  preference_groups?: readonly SuitePreferenceGroupMeta[];
}

/**
 * Data contract and TypeScript shape for settings update patch.
 */
export interface SettingsUpdatePatch {
  operator_call?: string;
  operator_name?: string;
  operator_qth?: string;
  home_grid?: string;
  home_county?: string;
  home_state?: string;
  lookup_cache_ttl_days?: number;
  radiograms_dir?: string;
  theme?: ThemeId;
  ui_font?: UiFontId;
  mono_font?: MonoFontId;
  font_size?: number;
  callsign_size?: number;
  panel_layout?: Record<string, PanelLayoutEntry>;
  default_precedence?: RadiogramPrecedence;
  default_hx?: string;
  default_print_layout?: NtsPrintLayout;
  auto_sync_interval_sec?: number;
  next_msg_number?: number;
  qrz_user?: string;
  qrz_pass?: string;
  clear_qrz_pass?: boolean;
  digital?: Partial<DigitalRoutingSettings> & {
    bpq_pass?: string;
    clear_bpq_pass?: boolean;
  };
}

/**
 * Data contract and TypeScript shape for queue counts.
 */
export interface QueueCounts {
  needs_action: number;
  ready_relay: number;
  followup: number;
  archive: number;
  all: number;
}

/**
 * Data contract and TypeScript shape for monthly SAR stats.
 */
export interface MonthlySarStats {
  month: string;
  originated: number;
  received: number;
  sent: number;
  delivered: number;
  total: number;
  bpl_eligible: boolean;
}
