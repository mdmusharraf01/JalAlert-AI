
/**
 * Types for groundwater data consumed by frontend pages.
 *
 * Data can come from:
 * - Generated JSON snapshots in `public/data/`
 * - Data assembled from FastAPI backend responses
 *
 * Property casing matches the JSON exactly (including `Station`,
 * `Latitude`, and `Longitude`).
 *
 * Nullable fields represent unavailable values. Never coerce null to 0.
 */

export type GroundwaterDataset =
  | "groundwater_readings"
  | "station_baselines";

/**
 * generated_snapshot: JSON generated ahead of time.
 * api_response: data assembled from backend API responses.
 */
export type GroundwaterDataKind =
  | "generated_snapshot"
  | "api_response";

export type BaselineStatus =
  | "ok"
  | "insufficient_history";

export interface GroundwaterMetadata {
  /** Snapshot schema version; null when the API does not provide one. */
  schema_version: number | null;

  dataset: GroundwaterDataset;

  /** Snapshot generation timestamp; null when the API does not provide one. */
  generated_at: string | null;

  data_kind: GroundwaterDataKind;

  source: string;
  district: string;
  state: string;

  /** Groundwater level unit, e.g. "m bgl". */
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
  /** Canonical station ID: station name + rounded coordinates. */
  station_id: string;

  Station: string;

  /** YYYY-MM-DD */
  record_date: string;

  /** Groundwater depth in metres below ground level. */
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
  /** Canonical station ID, unique across station baselines. */
  station_id: string;

  /** YYYY-MM-DD, or null if no observation exists. */
  latest_observed_date: string | null;

  latest_observed_level_m_bgl: number | null;

  /** Null when status is "insufficient_history". */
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
