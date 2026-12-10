import "server-only";

import { cache } from "react";

import { apiGet, apiGetAllPages } from "../api/client";
import type {
  BaselineStatus,
  BaselineStatusCounts,
  GroundwaterDataset,
  GroundwaterMetadata,
  GroundwaterReading,
  GroundwaterReadingsPayload,
  GroundwaterSummary,
  StationBaseline,
  StationBaselinesPayload,
} from "../types/groundwater";

/**
 * Central groundwater data loader backed by the FastAPI backend.
 *
 * All public getters share one request-scoped pipeline (`loadSnapshot`), so a
 * page that calls several getters triggers each backend request only once.
 * Every backend response is validated at runtime; nothing falls back to static
 * data, and malformed or inconsistent responses throw a descriptive error.
 */

const READINGS_PATH = "/api/v1/groundwater/readings";
const PREDICTIONS_PATH = "/api/v1/predictions";
const OVERVIEW_PATH = "/api/v1/analytics/overview";
const LEVEL_STATISTICS_PATH = "/api/v1/analytics/groundwater-levels";

const DATE_RANGE_BASIS =
  "Observation dates of all groundwater readings, including readings without a recorded groundwater level";
const LEVEL_TOLERANCE = 1e-9;
const SAMPLE_SIZE = 3;

type JsonRecord = Record<string, unknown>;

class GroundwaterDataError extends Error {
  constructor(message: string) {
    super(`Groundwater API data error: ${message}`);
    this.name = "GroundwaterDataError";
  }
}

// ---------------------------------------------------------------------------
// Runtime validation helpers
// ---------------------------------------------------------------------------

function describeValue(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

function asRecord(value: unknown, context: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new GroundwaterDataError(`${context} is not a JSON object`);
  }
  return value as JsonRecord;
}

function readString(
  record: JsonRecord,
  field: string,
  context: string,
  options: { allowEmpty?: boolean } = {},
): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw new GroundwaterDataError(
      `${context}.${field} must be a string, received ${describeValue(value)}`,
    );
  }
  if (!options.allowEmpty && value.trim().length === 0) {
    throw new GroundwaterDataError(`${context}.${field} must not be empty`);
  }
  return value;
}

function readNullableString(
  record: JsonRecord,
  field: string,
  context: string,
): string | null {
  if (record[field] === null) {
    return null;
  }
  return readString(record, field, context, { allowEmpty: true });
}

function readFiniteNumber(
  record: JsonRecord,
  field: string,
  context: string,
): number {
  const value = record[field];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new GroundwaterDataError(
      `${context}.${field} must be a finite number, received ${describeValue(value)}`,
    );
  }
  return value;
}

function readNullableFiniteNumber(
  record: JsonRecord,
  field: string,
  context: string,
): number | null {
  if (record[field] === null) {
    return null;
  }
  return readFiniteNumber(record, field, context);
}

function readInteger(
  record: JsonRecord,
  field: string,
  context: string,
  minimum: number,
): number {
  const value = record[field];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new GroundwaterDataError(
      `${context}.${field} must be an integer >= ${minimum}, received ${describeValue(value)}`,
    );
  }
  return value;
}

/**
 * Returns the YYYY-MM-DD part of a date or ISO datetime string, or null when the
 * value is not a real calendar date.
 */
function parseIsoDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value);
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  if (!year || !month || !day) {
    return null;
  }
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const isRealDate =
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day);
  return isRealDate ? `${year}-${month}-${day}` : null;
}

function readIsoDate(
  record: JsonRecord,
  field: string,
  context: string,
): string {
  const text = readString(record, field, context);
  const date = parseIsoDate(text);
  if (date === null) {
    throw new GroundwaterDataError(
      `${context}.${field} must be a calendar date (YYYY-MM-DD), received ${describeValue(text)}`,
    );
  }
  return date;
}

function readNullableIsoDate(
  record: JsonRecord,
  field: string,
  context: string,
): string | null {
  if (record[field] === null) {
    return null;
  }
  return readIsoDate(record, field, context);
}

function joinDistinct(values: readonly string[], separator: string): string {
  const distinct = new Set(
    values.map((value) => value.trim()).filter((value) => value.length > 0),
  );
  return [...distinct].sort().join(separator);
}

function sample(values: readonly string[]): string {
  const shown = values.slice(0, SAMPLE_SIZE).join("; ");
  return values.length > SAMPLE_SIZE
    ? `${shown}; … (${values.length} total)`
    : shown;
}

// ---------------------------------------------------------------------------
// Canonical station_id
// ---------------------------------------------------------------------------

/** numpy-style rounding to 4 decimals (round half to even on value * 10^4). */
function roundTo4Decimals(value: number): number {
  const scaled = value * 10_000;
  const floor = Math.floor(scaled);
  const fraction = scaled - floor;
  let rounded: number;
  if (fraction < 0.5) {
    rounded = floor;
  } else if (fraction > 0.5) {
    rounded = floor + 1;
  } else {
    rounded = floor % 2 === 0 ? floor : floor + 1;
  }
  return rounded / 10_000;
}

/**
 * Formats a coordinate like Python's `str(round(value, 4))`, which keeps a
 * trailing ".0" for whole numbers (13 -> "13.0") and drops other trailing zeros.
 */
function formatCoordinate(value: number, context: string): string {
  const text = String(roundTo4Decimals(value));
  if (/e/i.test(text)) {
    throw new GroundwaterDataError(
      `${context} coordinate ${value} cannot be formatted for a station_id`,
    );
  }
  return text.includes(".") ? text : `${text}.0`;
}

/** Station + " (" + latitude(4dp) + ", " + longitude(4dp) + ")" */
function buildStationId(
  station: string,
  latitude: number,
  longitude: number,
  context: string,
): string {
  return `${station} (${formatCoordinate(latitude, `${context}.latitude`)}, ${formatCoordinate(longitude, `${context}.longitude`)})`;
}

// ---------------------------------------------------------------------------
// Readings
// ---------------------------------------------------------------------------

interface ParsedRawReading {
  stationId: string;
  station: string;
  recordDate: string;
  level: number | null;
  latitude: number;
  longitude: number;
  district: string;
  state: string;
  tehsil: string;
  block: string | null;
  village: string | null;
  agency: string | null;
}

function parseRawReading(raw: unknown, index: number): ParsedRawReading {
  const context = `readings[${index}]`;
  const record = asRecord(raw, context);

  const station = readString(record, "station", context);
  const latitude = readFiniteNumber(record, "latitude", context);
  const longitude = readFiniteNumber(record, "longitude", context);

  return {
    stationId: buildStationId(station, latitude, longitude, context),
    station,
    recordDate: readIsoDate(record, "record_date", context),
    level: readNullableFiniteNumber(record, "groundwater_level_m_bgl", context),
    latitude,
    longitude,
    district: readString(record, "district", context),
    state: readString(record, "state", context),
    tehsil: readString(record, "tehsil", context, { allowEmpty: true }),
    block: readNullableString(record, "block", context),
    village: readNullableString(record, "village", context),
    agency: readNullableString(record, "agency", context),
  };
}

function toGroundwaterReading(
  parsed: ParsedRawReading,
  level: number,
): GroundwaterReading {
  return {
    station_id: parsed.stationId,
    Station: parsed.station,
    record_date: parsed.recordDate,
    groundwater_level_m_bgl: level,
    Latitude: parsed.latitude,
    Longitude: parsed.longitude,
    District: parsed.district,
    State: parsed.state,
    Tehsil: parsed.tehsil,
    Block: parsed.block,
    Village: parsed.village,
  };
}

// ---------------------------------------------------------------------------
// Predictions (station baselines)
// ---------------------------------------------------------------------------

interface ParsedPredictions {
  baselines: StationBaseline[];
  disclaimers: string[];
  minHistory: number;
}

function parseBaselineStatus(
  record: JsonRecord,
  context: string,
): BaselineStatus {
  const status = readString(record, "status", context);
  if (status === "ok" || status === "insufficient_history") {
    return status;
  }
  throw new GroundwaterDataError(
    `${context}.status ${describeValue(status)} is not supported by the frontend types (expected "ok" or "insufficient_history")`,
  );
}

function parsePredictions(payload: unknown): ParsedPredictions {
  const envelope = asRecord(payload, "predictions response");

  if (envelope["success"] !== true) {
    const message =
      typeof envelope["message"] === "string" ? envelope["message"] : "no message";
    throw new GroundwaterDataError(
      `predictions response reported failure: ${message}`,
    );
  }

  const minHistory = readInteger(envelope, "min_history", "predictions response", 1);

  const data = envelope["data"];
  if (!Array.isArray(data)) {
    throw new GroundwaterDataError("predictions response.data is not an array");
  }
  if (data.length === 0) {
    throw new GroundwaterDataError("predictions response.data is empty");
  }

  const seenIds = new Set<string>();
  const disclaimers: string[] = [];
  const baselines = data.map((item: unknown, index): StationBaseline => {
    const context = `predictions.data[${index}]`;
    const record = asRecord(item, context);

    const stationId = readString(record, "station_id", context);
    if (seenIds.has(stationId)) {
      throw new GroundwaterDataError(
        `${context}.station_id ${describeValue(stationId)} is duplicated`,
      );
    }
    seenIds.add(stationId);

    const status = parseBaselineStatus(record, context);
    const predicted = readNullableFiniteNumber(
      record,
      "predicted_level_m_bgl",
      context,
    );
    if (status === "ok" && predicted === null) {
      throw new GroundwaterDataError(
        `${context} has status "ok" but no predicted_level_m_bgl`,
      );
    }
    if (status === "insufficient_history" && predicted !== null) {
      throw new GroundwaterDataError(
        `${context} has status "insufficient_history" but a predicted_level_m_bgl`,
      );
    }

    disclaimers.push(readString(record, "disclaimer", context));

    return {
      station_id: stationId,
      latest_observed_date: readNullableIsoDate(
        record,
        "latest_observed_date",
        context,
      ),
      latest_observed_level_m_bgl: readNullableFiniteNumber(
        record,
        "latest_observed_level_m_bgl",
        context,
      ),
      predicted_level_m_bgl: predicted,
      observation_count: readInteger(record, "observation_count", context, 0),
      forecast_method: readString(record, "forecast_method", context),
      status,
      history_std_m: readNullableFiniteNumber(record, "history_std_m", context),
    };
  });

  return { baselines, disclaimers, minHistory };
}

function countStatuses(baselines: readonly StationBaseline[]): BaselineStatusCounts {
  const counts: BaselineStatusCounts = { ok: 0, insufficient_history: 0 };
  for (const baseline of baselines) {
    counts[baseline.status] += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

interface ParsedOverview {
  totalStations: number;
  totalReadings: number;
  validReadings: number;
  missingReadings: number;
  firstObservation: string;
  lastObservation: string;
}

function parseOverview(payload: unknown): ParsedOverview {
  const context = "analytics overview";
  const record = asRecord(payload, `${context} response`);

  const totalReadings = readInteger(record, "total_readings", context, 0);
  const validReadings = readInteger(record, "valid_readings", context, 0);
  const missingReadings = readInteger(record, "missing_readings", context, 0);

  if (validReadings + missingReadings !== totalReadings) {
    throw new GroundwaterDataError(
      `${context}: valid_readings (${validReadings}) + missing_readings (${missingReadings}) does not equal total_readings (${totalReadings})`,
    );
  }
  if (totalReadings === 0) {
    throw new GroundwaterDataError(`${context}: backend holds no readings`);
  }

  const firstObservation = readNullableIsoDate(record, "first_observation", context);
  const lastObservation = readNullableIsoDate(record, "last_observation", context);
  if (firstObservation === null || lastObservation === null) {
    throw new GroundwaterDataError(
      `${context}: first_observation and last_observation are required when readings exist`,
    );
  }
  if (firstObservation > lastObservation) {
    throw new GroundwaterDataError(
      `${context}: first_observation (${firstObservation}) is after last_observation (${lastObservation})`,
    );
  }

  return {
    totalStations: readInteger(record, "total_stations", context, 1),
    totalReadings,
    validReadings,
    missingReadings,
    firstObservation,
    lastObservation,
  };
}

interface ParsedLevelStatistics {
  unit: string;
  min: number | null;
  max: number | null;
}

function parseLevelStatistics(payload: unknown): ParsedLevelStatistics {
  const context = "groundwater level statistics";
  const record = asRecord(payload, `${context} response`);

  const mean = readNullableFiniteNumber(record, "mean_level_m_bgl", context);
  const min = readNullableFiniteNumber(record, "min_level_m_bgl", context);
  const max = readNullableFiniteNumber(record, "max_level_m_bgl", context);
  if (mean !== null && min !== null && max !== null) {
    if (min > mean || mean > max) {
      throw new GroundwaterDataError(
        `${context}: expected min <= mean <= max, received ${min}, ${mean}, ${max}`,
      );
    }
  }

  return { unit: readString(record, "unit", context), min, max };
}

// ---------------------------------------------------------------------------
// Shared pipeline
// ---------------------------------------------------------------------------

interface MetadataBase {
  source: string;
  district: string;
  state: string;
  groundwater_level_unit: string;
  min_history: number;
  forecast_method: string;
  disclaimer: string;
}

interface GroundwaterSnapshot {
  readings: GroundwaterReading[];
  baselines: StationBaseline[];
  summary: GroundwaterSummary;
  metadataBase: MetadataBase;
}

function assertConsistent(
  rawReadings: readonly ParsedRawReading[],
  validReadings: readonly GroundwaterReading[],
  baselines: readonly StationBaseline[],
  overview: ParsedOverview,
  levels: ParsedLevelStatistics,
): void {
  if (rawReadings.length !== overview.totalReadings) {
    throw new GroundwaterDataError(
      `fetched ${rawReadings.length} readings but the overview reports ${overview.totalReadings}; the backend data may have changed between requests`,
    );
  }
  if (validReadings.length !== overview.validReadings) {
    throw new GroundwaterDataError(
      `${validReadings.length} readings have a groundwater level but the overview reports ${overview.validReadings} valid readings`,
    );
  }
  if (rawReadings.length - validReadings.length !== overview.missingReadings) {
    throw new GroundwaterDataError(
      `${rawReadings.length - validReadings.length} readings lack a groundwater level but the overview reports ${overview.missingReadings} missing readings`,
    );
  }
  if (validReadings.length === 0) {
    throw new GroundwaterDataError("no reading has a groundwater level");
  }

  const readingIds = new Set(rawReadings.map((reading) => reading.stationId));
  const baselineIds = new Set(baselines.map((baseline) => baseline.station_id));
  const missingBaselines = [...readingIds].filter((id) => !baselineIds.has(id));
  const unmatchedBaselines = [...baselineIds].filter((id) => !readingIds.has(id));
  if (missingBaselines.length > 0 || unmatchedBaselines.length > 0) {
    throw new GroundwaterDataError(
      `station_id mismatch between readings and predictions (the canonical station_id format may have drifted). Readings without a baseline: ${sample(missingBaselines) || "none"}. Baselines without readings: ${sample(unmatchedBaselines) || "none"}`,
    );
  }
  if (overview.totalStations !== baselineIds.size) {
    throw new GroundwaterDataError(
      `overview reports ${overview.totalStations} stations but predictions contain ${baselineIds.size}`,
    );
  }

  const fetchedLevels = validReadings.map(
    (reading) => reading.groundwater_level_m_bgl,
  );
  const fetchedMin = Math.min(...fetchedLevels);
  const fetchedMax = Math.max(...fetchedLevels);
  if (
    levels.min === null ||
    levels.max === null ||
    Math.abs(fetchedMin - levels.min) > LEVEL_TOLERANCE ||
    Math.abs(fetchedMax - levels.max) > LEVEL_TOLERANCE
  ) {
    throw new GroundwaterDataError(
      `groundwater level statistics (min ${levels.min}, max ${levels.max}) disagree with the fetched readings (min ${fetchedMin}, max ${fetchedMax})`,
    );
  }
}

const loadSnapshot = cache(async (): Promise<GroundwaterSnapshot> => {
  const [rawItems, predictionsPayload, overviewPayload, levelsPayload] =
    await Promise.all([
      apiGetAllPages<unknown>(READINGS_PATH, "readings"),
      apiGet<unknown>(PREDICTIONS_PATH),
      apiGet<unknown>(OVERVIEW_PATH),
      apiGet<unknown>(LEVEL_STATISTICS_PATH),
    ]);

  if (rawItems.length === 0) {
    throw new GroundwaterDataError("readings endpoint returned no records");
  }

  const rawReadings = rawItems.map(parseRawReading);
  const predictions = parsePredictions(predictionsPayload);
  const overview = parseOverview(overviewPayload);
  const levels = parseLevelStatistics(levelsPayload);

  // Records without a groundwater level are excluded, never converted to 0.
  const readings: GroundwaterReading[] = [];
  for (const parsed of rawReadings) {
    if (parsed.level !== null) {
      readings.push(toGroundwaterReading(parsed, parsed.level));
    }
  }

  assertConsistent(rawReadings, readings, predictions.baselines, overview, levels);

  const agencies = joinDistinct(
    rawReadings.flatMap((reading) => (reading.agency === null ? [] : [reading.agency])),
    ", ",
  );

  return {
    readings,
    baselines: predictions.baselines,
    summary: {
      total_records: overview.totalReadings,
      valid_observations: overview.validReadings,
      unavailable_observations: overview.missingReadings,
      unique_stations: overview.totalStations,
      date_range: {
        start: overview.firstObservation,
        end: overview.lastObservation,
        basis: DATE_RANGE_BASIS,
      },
      baseline_status_counts: countStatuses(predictions.baselines),
    },
    metadataBase: {
      source: agencies
        ? `JalAlert AI backend API (/api/v1); readings reported by ${agencies}`
        : "JalAlert AI backend API (/api/v1)",
      district: joinDistinct(rawReadings.map((reading) => reading.district), ", "),
      state: joinDistinct(rawReadings.map((reading) => reading.state), ", "),
      groundwater_level_unit: levels.unit,
      min_history: predictions.minHistory,
      forecast_method: joinDistinct(
        predictions.baselines.map((baseline) => baseline.forecast_method),
        ", ",
      ),
      disclaimer: joinDistinct(predictions.disclaimers, " "),
    },
  };
});

function buildMetadata(
  dataset: GroundwaterDataset,
  base: MetadataBase,
): GroundwaterMetadata {
  return {
    schema_version: null,
    dataset,
    generated_at: null,
    data_kind: "api_response",
    ...base,
  };
}

// ---------------------------------------------------------------------------
// Public getters
// ---------------------------------------------------------------------------

export async function getGroundwaterReadings(): Promise<GroundwaterReadingsPayload> {
  const snapshot = await loadSnapshot();
  return {
    metadata: buildMetadata("groundwater_readings", snapshot.metadataBase),
    summary: snapshot.summary,
    readings: snapshot.readings,
  };
}

export async function getStationBaselines(): Promise<StationBaselinesPayload> {
  const snapshot = await loadSnapshot();
  return {
    metadata: buildMetadata("station_baselines", snapshot.metadataBase),
    summary: snapshot.summary,
    stations: snapshot.baselines,
  };
}

export async function getGroundwaterSummary(): Promise<GroundwaterSummary> {
  const snapshot = await loadSnapshot();
  return snapshot.summary;
}