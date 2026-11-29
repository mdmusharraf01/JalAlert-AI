// src/app/map/page.tsx
import type { ReactNode } from "react";
import { CalendarRange, Info, LocateFixed, MapPin, MapPinOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
  getStationBaselines,
} from "../../lib/data/groundwater";
import { StationMap } from "../../components/dashboard/station-map";
import type { StationMapPoint } from "../../components/dashboard/station-map";
import type {
  GroundwaterMetadata,
  GroundwaterReading,
  GroundwaterSummary,
  StationBaseline,
} from "../../lib/types/groundwater";

/* ---------------------------------------------------------------------------
   Formatting helpers
   -------------------------------------------------------------------------- */
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

function formatIsoDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  return `${Number(match[3])} ${MONTHS[month - 1]} ${match[1]}`;
}

function formatPeriod(range: GroundwaterSummary["date_range"]): string {
  return `${formatIsoDate(range.start)} \u2013 ${formatIsoDate(range.end)}`;
}

function sharePercent(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

/* ---------------------------------------------------------------------------
   Snapshot consistency (same check as the Overview page)
   -------------------------------------------------------------------------- */
const SHARED_METADATA_FIELDS = [
  "generated_at",
  "forecast_method",
  "min_history",
  "groundwater_level_unit",
  "district",
  "state",
] as const satisfies readonly (keyof GroundwaterMetadata)[];

function assertConsistentMetadata(
  readings: GroundwaterMetadata,
  baselines: GroundwaterMetadata,
): void {
  const mismatches = SHARED_METADATA_FIELDS.filter(
    (field) => readings[field] !== baselines[field],
  ).map(
    (field) =>
      `${field}: groundwater-readings.json=${JSON.stringify(
        readings[field],
      )} vs station-baselines.json=${JSON.stringify(baselines[field])}`,
  );

  if (mismatches.length > 0) {
    throw new Error(
      `Inconsistent groundwater snapshots: groundwater-readings.json and ` +
        `station-baselines.json disagree on shared metadata (${mismatches.join(
          "; ",
        )}). Re-run the Python exporter so both files are generated together.`,
    );
  }
}

/* ---------------------------------------------------------------------------
   Station map points (built from readings, joined to baselines by station_id)
   -------------------------------------------------------------------------- */
function textOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value.trim() === "" ? null : value;
}

function hasValidCoordinates(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

type StationPoints = {
  readonly points: readonly StationMapPoint[];
  /** Plotted stations whose station_id has no record in the baselines file. */
  readonly withoutBaselineCount: number;
};

function buildStationPoints(
  readings: readonly GroundwaterReading[],
  baselines: readonly StationBaseline[],
): StationPoints {
  // Exact station_id keys only; station names are never used to join.
  const baselineById = new Map<string, StationBaseline>();
  for (const baseline of baselines) {
    baselineById.set(baseline.station_id, baseline);
  }

  // Readings are grouped by exact station_id: the first reading that has usable
  // coordinates supplies the station's location and descriptive fields. Coordinates
  // are passed through exactly as stored (no averaging, rounding or correction).
  const pointsById = new Map<string, StationMapPoint>();
  let withoutBaselineCount = 0;

  for (const reading of readings) {
    if (pointsById.has(reading.station_id)) continue;
    if (!hasValidCoordinates(reading.Latitude, reading.Longitude)) continue;

    const baseline = baselineById.get(reading.station_id);
    if (baseline === undefined) withoutBaselineCount += 1;

    pointsById.set(reading.station_id, {
      station_id: reading.station_id,
      name: textOrNull(reading.Station),
      latitude: reading.Latitude,
      longitude: reading.Longitude,
      district: textOrNull(reading.District),
      block: textOrNull(reading.Block),
      village: textOrNull(reading.Village),
      // Latest observation fields come from the baseline record, never from
      // predicted_level_m_bgl. `??` keeps a genuine 0 and maps only null/undefined.
      latestObservedDate: baseline?.latest_observed_date ?? null,
      latestObservedLevel: baseline?.latest_observed_level_m_bgl ?? null,
    });
  }

  return { points: Array.from(pointsById.values()), withoutBaselineCount };
}

/* ---------------------------------------------------------------------------
   Building blocks (mirroring the Overview page's Panel / MetricCard)
   -------------------------------------------------------------------------- */
type PanelProps = {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly icon: LucideIcon;
  readonly children: ReactNode;
  readonly className?: string;
};

function Panel({
  id,
  title,
  description,
  icon: Icon,
  children,
  className,
}: PanelProps) {
  const headingId = `${id}-heading`;

  return (
    <section
      aria-labelledby={headingId}
      className={[
        "rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-6",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"
        >
          <Icon className="size-[18px]" strokeWidth={2} />
        </span>

        <div className="min-w-0">
          <h3
            id={headingId}
            className="text-base font-semibold tracking-tight text-foreground"
          >
            {title}
          </h3>
          {description ? (
            <p className="mt-0.5 text-sm text-foreground-secondary">
              {description}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-5">{children}</div>
    </section>
  );
}

type MetricCardProps = {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly icon: LucideIcon;
};

function MetricCard({ label, value, note, icon: Icon }: MetricCardProps) {
  return (
    <div className="flex flex-col rounded-xl border border-border bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <dt className="text-sm font-medium text-foreground-secondary">
          {label}
        </dt>
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-foreground-muted"
        />
      </div>

      <dd className="mt-3 text-3xl font-semibold tracking-tight text-foreground tabular-nums">
        {value}
      </dd>

      <p className="mt-1 text-xs text-foreground-muted">{note}</p>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page introduction and metrics
   -------------------------------------------------------------------------- */
type PageIntroProps = {
  readonly district: string;
  readonly state: string;
  readonly period: string;
};

function PageIntro({ district, state, period }: PageIntroProps) {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Regional Map
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
            Shows where groundwater monitoring stations are located across{" "}
            {district} district, {state}. Select a station marker to see its
            name, administrative details and its latest recorded observation.
          </p>
        </div>

        <p className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground-secondary">
          <CalendarRange
            aria-hidden="true"
            className="size-3.5 text-accent"
          />
          <span>Data period: {period}</span>
        </p>
      </div>

      <div className="flex gap-3 rounded-lg border border-border bg-surface-muted p-3.5">
        <Info
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-foreground-muted"
        />
        <p className="text-sm leading-relaxed text-foreground-secondary">
          <span className="font-semibold text-foreground">
            This is a station-location map.
          </span>{" "}
          It is not a water-shortage or risk map, and marker colour does not
          indicate groundwater condition.
        </p>
      </div>
    </header>
  );
}

type MapMetricsProps = {
  readonly totalStations: number;
  readonly plottedStations: number;
  readonly unplottedStations: number;
};

function MapMetrics({
  totalStations,
  plottedStations,
  unplottedStations,
}: MapMetricsProps) {
  return (
    <section aria-labelledby="map-metrics-heading">
      <h3 id="map-metrics-heading" className="sr-only">
        Station location metrics
      </h3>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          label="Monitoring stations"
          value={formatInt(totalStations)}
          note="Stations represented in dataset"
          icon={MapPin}
        />
        <MetricCard
          label="With usable coordinates"
          value={formatInt(plottedStations)}
          note={`${sharePercent(plottedStations, totalStations).toFixed(
            1,
          )}% of stations; shown on the map`}
          icon={LocateFixed}
        />
        <MetricCard
          label="Without usable coordinates"
          value={formatInt(unplottedStations)}
          note="Not plotted; no location is estimated"
          icon={MapPinOff}
        />
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default async function RegionalMapPage() {
  const [readingsPayload, baselinesPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getStationBaselines(),
    getGroundwaterSummary(),
  ]);

  const readingsMeta = readingsPayload.metadata;
  const baselineMeta = baselinesPayload.metadata;

  assertConsistentMetadata(readingsMeta, baselineMeta);

  const unit = readingsMeta.groundwater_level_unit;
  const period = formatPeriod(summary.date_range);

  const { points, withoutBaselineCount } = buildStationPoints(
    readingsPayload.readings,
    baselinesPayload.stations,
  );

  const totalStations = summary.unique_stations;
  const plottedStations = points.length;
  const unplottedStations = Math.max(0, totalStations - plottedStations);

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageIntro
        district={readingsMeta.district}
        state={readingsMeta.state}
        period={period}
      />

      <MapMetrics
        totalStations={totalStations}
        plottedStations={plottedStations}
        unplottedStations={unplottedStations}
      />

      <Panel
        id="station-locations"
        title="Monitoring station locations"
        description={`Recorded station coordinates with each station's latest observation. Depths are in ${unit}: larger values mean a deeper water table.`}
        icon={MapPin}
      >
        <StationMap points={points} unit={unit} />

        {unplottedStations > 0 || withoutBaselineCount > 0 ? (
          <div className="mt-4 space-y-1 text-xs leading-relaxed text-foreground-muted">
            {unplottedStations > 0 ? (
              <p>
                {formatInt(unplottedStations)} station(s) have no reading with
                valid coordinates, so they are not shown. Coordinates are never
                estimated or averaged.
              </p>
            ) : null}
            {withoutBaselineCount > 0 ? (
              <p>
                {formatInt(withoutBaselineCount)} plotted station(s) have no
                matching baseline record, so their latest observation shows as
                not available.
              </p>
            ) : null}
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
