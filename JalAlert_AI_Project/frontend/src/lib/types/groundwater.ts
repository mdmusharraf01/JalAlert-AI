/**
 * Types for the generated groundwater snapshots in `public/data/`.
 * Property casing matches the JSON exactly (including `Station`, `Latitude`, ...).
 * Nullable fields are `T | null`; null means "unavailable" and must never be
 * coerced to 0.
 */

export type GroundwaterDataset = "groundwater_readings" | "station_baselines";

export type GroundwaterDataKind = "generated_snapshot";

export type BaselineStatus = "ok" | "insufficient_history";

export interface GroundwaterMetadata {
  schema_version: number;
  dataset: GroundwaterDataset;
  /** ISO 8601 timestamp */
  generated_at: string;
  data_kind: GroundwaterDataKind;
  source: string;
  district: string;
  state: string;
  /** e.g. "m bgl" (metres below ground level) */
  groundwater_level_unit: string;
  min_history: number;
  forecast_method: string;
  disclaimer: string;
}

export interface GroundwaterDateRange {
  start: string;
  end: string;
  basis: string;
}

export interface BaselineStatusCounts {
  ok: number;
  insufficient_history: number;
}

export interface GroundwaterSummary {
  total_records: number;
  valid_observations: number;
  unavailable_observations: number;
  unique_stations: number;
  date_range: GroundwaterDateRange;
  baseline_status_counts: BaselineStatusCounts;
}

export interface GroundwaterReading {
  /** Unique station identifier (repeats across readings, unique in baselines). */
  station_id: string;
  Station: string;
  /** YYYY-MM-DD */
  record_date: string;
  groundwater_level_m_bgl: number;
  Latitude: number;
  Longitude: number;
  District: string;
  State: string;
  Tehsil: string;
  Block: string | null;
  Village: string | null;
}

export interface StationBaseline {
  /** Unique across the baselines file. */
  station_id: string;
  /** YYYY-MM-DD, or null if no observation exists */
  latest_observed_date: string | null;
  latest_observed_level_m_bgl: number | null;
  /** null when status is "insufficient_history" */
  predicted_level_m_bgl: number | null;
  observation_count: number;
  forecast_method: string;
  status: BaselineStatus;
  history_std_m: number | null;
}

export interface GroundwaterReadingsPayload {
  metadata: GroundwaterMetadata;
  summary: GroundwaterSummary;
  readings: GroundwaterReading[];
}

export interface StationBaselinesPayload {
  metadata: GroundwaterMetadata;
  summary: GroundwaterSummary;
  stations: StationBaseline[];
}
