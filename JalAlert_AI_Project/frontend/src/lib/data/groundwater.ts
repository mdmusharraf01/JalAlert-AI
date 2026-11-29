import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";

import type {
  BaselineStatus,
  GroundwaterDataset,
  GroundwaterMetadata,
  GroundwaterReading,
  GroundwaterReadingsPayload,
  GroundwaterSummary,
  StationBaseline,
  StationBaselinesPayload,
} from "../types/groundwater";

const READINGS_FILE = "groundwater-readings.json";
const BASELINES_FILE = "station-baselines.json";

const BASELINE_STATUSES: readonly BaselineStatus[] = ["ok", "insufficient_history"];
const DATASETS: readonly GroundwaterDataset[] = ["groundwater_readings", "station_baselines"];

export class GroundwaterDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GroundwaterDataError";
  }
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                          */
/* -------------------------------------------------------------------------- */

type JsonRecord = Record<string, unknown>;

/** `file` is the JSON file name; `at` is the path being validated, e.g. "readings[12]". */
interface Ctx {
  file: string;
  at: string;
}

function fail(c: Ctx, key: string | undefined, problem: string): never {
  const location = key === undefined ? c.at : `${c.at}.${key}`;
  throw new GroundwaterDataError(`${c.file}: ${location} ${problem}`);
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, c: Ctx): JsonRecord {
  if (!isRecord(value)) fail(c, undefined, `must be an object, got ${describe(value)}`);
  return value;
}

function readField(obj: JsonRecord, key: string, c: Ctx): unknown {
  if (!(key in obj)) fail(c, key, "is missing");
  return obj[key];
}

function readString(obj: JsonRecord, key: string, c: Ctx): string {
  const value = readField(obj, key, c);
  if (typeof value !== "string") fail(c, key, `must be a string, got ${describe(value)}`);
  return value;
}

function readNullableString(obj: JsonRecord, key: string, c: Ctx): string | null {
  const value = readField(obj, key, c);
  if (value === null) return null;
  if (typeof value !== "string") fail(c, key, `must be a string or null, got ${describe(value)}`);
  return value;
}

function readNumber(obj: JsonRecord, key: string, c: Ctx): number {
  const value = readField(obj, key, c);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(c, key, `must be a finite number, got ${describe(value)} (${String(value)})`);
  }
  return value;
}

function readNullableNumber(obj: JsonRecord, key: string, c: Ctx): number | null {
  const value = readField(obj, key, c);
  if (value === null) return null; // preserved exactly; never coerced to 0
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(c, key, `must be a finite number or null, got ${describe(value)} (${String(value)})`);
  }
  return value;
}

function readCount(obj: JsonRecord, key: string, c: Ctx): number {
  const value = readNumber(obj, key, c);
  if (!Number.isInteger(value) || value < 0) {
    fail(c, key, `must be a non-negative integer, got ${value}`);
  }
  return value;
}

function readLiteral<T extends string>(
  obj: JsonRecord,
  key: string,
  c: Ctx,
  allowed: readonly T[],
): T {
  const value = readString(obj, key, c);
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) {
    fail(c, key, `must be one of ${allowed.map((a) => `"${a}"`).join(", ")}, got "${value}"`);
  }
  return match;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function checkDate(value: string, key: string, c: Ctx): string {
  if (!isValidIsoDate(value)) fail(c, key, `must be a valid YYYY-MM-DD date, got "${value}"`);
  return value;
}

function readDate(obj: JsonRecord, key: string, c: Ctx): string {
  return checkDate(readString(obj, key, c), key, c);
}

function readNullableDate(obj: JsonRecord, key: string, c: Ctx): string | null {
  const value = readNullableString(obj, key, c);
  return value === null ? null : checkDate(value, key, c);
}

function readTimestamp(obj: JsonRecord, key: string, c: Ctx): string {
  const value = readString(obj, key, c);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(Date.parse(value))) {
    fail(c, key, `must be an ISO 8601 timestamp, got "${value}"`);
  }
  return value;
}

function readNonEmptyString(obj: JsonRecord, key: string, c: Ctx): string {
  const value = readString(obj, key, c);
  if (value.trim() === "") fail(c, key, "must not be empty");
  return value;
}

function readArray(obj: JsonRecord, key: string, c: Ctx): readonly unknown[] {
  const value = readField(obj, key, c);
  if (!Array.isArray(value)) fail(c, key, `must be an array, got ${describe(value)}`);
  const items: readonly unknown[] = value;
  return items;
}

/* -------------------------------------------------------------------------- */
/* Structure validators                                                        */
/* -------------------------------------------------------------------------- */

function validateMetadata(
  value: unknown,
  file: string,
  expectedDataset: GroundwaterDataset,
): GroundwaterMetadata {
  const c: Ctx = { file, at: "metadata" };
  const obj = asRecord(value, c);

  const dataset = readLiteral(obj, "dataset", c, DATASETS);
  if (dataset !== expectedDataset) {
    fail(c, "dataset", `must be "${expectedDataset}" for this file, got "${dataset}"`);
  }

  return {
    schema_version: readNumber(obj, "schema_version", c),
    dataset,
    generated_at: readTimestamp(obj, "generated_at", c),
    data_kind: readLiteral(obj, "data_kind", c, ["generated_snapshot"] as const),
    source: readString(obj, "source", c),
    district: readString(obj, "district", c),
    state: readString(obj, "state", c),
    groundwater_level_unit: readString(obj, "groundwater_level_unit", c),
    min_history: readNumber(obj, "min_history", c),
    forecast_method: readString(obj, "forecast_method", c),
    disclaimer: readString(obj, "disclaimer", c),
  };
}

function validateSummary(value: unknown, file: string): GroundwaterSummary {
  const c: Ctx = { file, at: "summary" };
  const obj = asRecord(value, c);

  const rangeCtx: Ctx = { file, at: "summary.date_range" };
  const range = asRecord(readField(obj, "date_range", c), rangeCtx);

  const countsCtx: Ctx = { file, at: "summary.baseline_status_counts" };
  const counts = asRecord(readField(obj, "baseline_status_counts", c), countsCtx);

  return {
    total_records: readCount(obj, "total_records", c),
    valid_observations: readCount(obj, "valid_observations", c),
    unavailable_observations: readCount(obj, "unavailable_observations", c),
    unique_stations: readCount(obj, "unique_stations", c),
    date_range: {
      start: readString(range, "start", rangeCtx),
      end: readString(range, "end", rangeCtx),
      basis: readString(range, "basis", rangeCtx),
    },
    baseline_status_counts: {
      ok: readCount(counts, "ok", countsCtx),
      insufficient_history: readCount(counts, "insufficient_history", countsCtx),
    },
  };
}

function validateReading(value: unknown, file: string, index: number): GroundwaterReading {
  const c: Ctx = { file, at: `readings[${index}]` };
  const obj = asRecord(value, c);

  const latitude = readNumber(obj, "Latitude", c);
  if (latitude < -90 || latitude > 90) fail(c, "Latitude", `must be within [-90, 90], got ${latitude}`);
  const longitude = readNumber(obj, "Longitude", c);
  if (longitude < -180 || longitude > 180) {
    fail(c, "Longitude", `must be within [-180, 180], got ${longitude}`);
  }

  return {
    station_id: readNonEmptyString(obj, "station_id", c),
    Station: readString(obj, "Station", c),
    record_date: readDate(obj, "record_date", c),
    groundwater_level_m_bgl: readNumber(obj, "groundwater_level_m_bgl", c),
    Latitude: latitude,
    Longitude: longitude,
    District: readString(obj, "District", c),
    State: readString(obj, "State", c),
    Tehsil: readString(obj, "Tehsil", c),
    Block: readNullableString(obj, "Block", c),
    Village: readNullableString(obj, "Village", c),
  };
}

function validateBaseline(value: unknown, file: string, index: number): StationBaseline {
  const c: Ctx = { file, at: `stations[${index}]` };
  const obj = asRecord(value, c);

  return {
    station_id: readNonEmptyString(obj, "station_id", c),
    latest_observed_date: readNullableDate(obj, "latest_observed_date", c),
    latest_observed_level_m_bgl: readNullableNumber(obj, "latest_observed_level_m_bgl", c),
    predicted_level_m_bgl: readNullableNumber(obj, "predicted_level_m_bgl", c),
    observation_count: readCount(obj, "observation_count", c),
    forecast_method: readString(obj, "forecast_method", c),
    status: readLiteral(obj, "status", c, BASELINE_STATUSES),
    history_std_m: readNullableNumber(obj, "history_std_m", c),
  };
}

function validateReadingsPayload(value: unknown, file: string): GroundwaterReadingsPayload {
  const root: Ctx = { file, at: "$" };
  const obj = asRecord(value, root);

  const metadata = validateMetadata(readField(obj, "metadata", root), file, "groundwater_readings");
  const summary = validateSummary(readField(obj, "summary", root), file);
  const readings = readArray(obj, "readings", root).map((item, index) =>
    validateReading(item, file, index),
  );

  if (readings.length !== summary.valid_observations) {
    fail(
      root,
      "readings",
      `has ${readings.length} records but summary.valid_observations is ${summary.valid_observations}`,
    );
  }

  return { metadata, summary, readings };
}

function validateBaselinesPayload(value: unknown, file: string): StationBaselinesPayload {
  const root: Ctx = { file, at: "$" };
  const obj = asRecord(value, root);

  const metadata = validateMetadata(readField(obj, "metadata", root), file, "station_baselines");
  const summary = validateSummary(readField(obj, "summary", root), file);
  const stations = readArray(obj, "stations", root).map((item, index) =>
    validateBaseline(item, file, index),
  );

  // station_id is the unique identifier in this file.
  const seen = new Map<string, number>();
  stations.forEach((station, index) => {
    const firstIndex = seen.get(station.station_id);
    if (firstIndex !== undefined) {
      fail(
        { file, at: `stations[${index}]` },
        "station_id",
        `"${station.station_id}" duplicates stations[${firstIndex}]`,
      );
    }
    seen.set(station.station_id, index);
  });

  if (stations.length !== summary.unique_stations) {
    fail(
      root,
      "stations",
      `has ${stations.length} records but summary.unique_stations is ${summary.unique_stations}`,
    );
  }

  // Consistency between the file's own records and its summary (no recalculation of baselines).
  const ok = stations.filter((s) => s.status === "ok").length;
  const insufficient = stations.length - ok;
  const expected = summary.baseline_status_counts;
  if (ok !== expected.ok || insufficient !== expected.insufficient_history) {
    fail(
      root,
      "stations",
      `status counts (ok=${ok}, insufficient_history=${insufficient}) do not match ` +
        `summary.baseline_status_counts (ok=${expected.ok}, insufficient_history=${expected.insufficient_history})`,
    );
  }

  return { metadata, summary, stations };
}

/* -------------------------------------------------------------------------- */
/* File access                                                                 */
/* -------------------------------------------------------------------------- */

async function readJsonFile(fileName: string): Promise<unknown> {
  // Next runs from the frontend directory, so process.cwd() is `frontend/`.
  const filePath = path.join(process.cwd(), "public", "data", fileName);

  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new GroundwaterDataError(
        `${fileName}: file not found at ${filePath}. Run the Python exporter to generate it.`,
      );
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new GroundwaterDataError(`${fileName}: could not read ${filePath}: ${reason}`);
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GroundwaterDataError(`${fileName}: invalid JSON: ${reason}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

/** All historical readings plus shared metadata and summary. */
export async function getGroundwaterReadings(): Promise<GroundwaterReadingsPayload> {
  "use cache";
  cacheLife("max");
  return validateReadingsPayload(await readJsonFile(READINGS_FILE), READINGS_FILE);
}

/** One baseline record per station (`station_id` is unique) plus metadata and summary. */
export async function getStationBaselines(): Promise<StationBaselinesPayload> {
  "use cache";
  cacheLife("max");
  return validateBaselinesPayload(await readJsonFile(BASELINES_FILE), BASELINES_FILE);
}

/** Shared dataset summary, taken from the readings snapshot. */
export async function getGroundwaterSummary(): Promise<GroundwaterSummary> {
  const { summary } = await getGroundwaterReadings();
  return summary;
}
