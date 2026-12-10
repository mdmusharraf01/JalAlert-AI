// src/app/map/page.tsx
import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  CalendarRange,
  Database,
  Info,
  LocateFixed,
  MapPin,
  MapPinOff,
  Ruler,
} from "lucide-react";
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
   Building blocks (same token classes as the redesigned Dashboard / Analytics)
   -------------------------------------------------------------------------- */
type PanelProps = {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly icon: LucideIcon;
  readonly children: ReactNode;
  readonly className?: string;
  /** Larger padding and title for the primary visualization. */
  readonly prominent?: boolean;
};

function Panel({
  id,
  title,
  description,
  icon: Icon,
  children,
  className,
  prominent = false,
}: PanelProps) {
  const headingId = `${id}-heading`;

  return (
    <section
      aria-labelledby={headingId}
      className={[
        "min-w-0 rounded-xl border border-border bg-surface shadow-sm",
        prominent ? "p-5 sm:p-8" : "p-5 sm:p-6",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={[
            "mt-0.5 flex shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent",
            prominent ? "size-10" : "size-9",
          ].join(" ")}
        >
          <Icon
            className={prominent ? "size-5" : "size-[18px]"}
            strokeWidth={1.75}
          />
        </span>

        <div className="min-w-0 max-w-3xl">
          <h3
            id={headingId}
            className={[
              "font-semibold tracking-tight text-foreground",
              prominent ? "text-xl" : "text-base",
            ].join(" ")}
          >
            {title}
          </h3>
          {description ? (
            <p
              className={[
                "text-foreground-secondary",
                prominent
                  ? "mt-1 text-sm leading-relaxed"
                  : "mt-0.5 text-sm",
              ].join(" ")}
            >
              {description}
            </p>
          ) : null}
        </div>
      </div>

      <div className={prominent ? "mt-6" : "mt-5"}>{children}</div>
    </section>
  );
}

type MetricTone = "accent" | "neutral" | "success";

const METRIC_CHIP: Record<MetricTone, string> = {
  accent: "bg-accent-soft text-accent",
  neutral: "bg-surface-muted text-foreground-secondary",
  success: "bg-success-soft text-success",
};

type MetricCardProps = {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly icon: LucideIcon;
  readonly tone: MetricTone;
};

function MetricCard({
  label,
  value,
  note,
  icon: Icon,
  tone,
}: MetricCardProps) {
  return (
    <div className="flex gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm">
      <span
        aria-hidden="true"
        className={[
          "flex size-11 shrink-0 items-center justify-center rounded-lg",
          METRIC_CHIP[tone],
        ].join(" ")}
      >
        <Icon className="size-5" strokeWidth={1.75} />
      </span>

      <div className="min-w-0">
        <dt className="text-sm font-medium text-foreground-secondary">
          {label}
        </dt>
        <dd className="mt-1 break-words text-3xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </dd>
        <dd className="mt-1 text-xs leading-relaxed text-foreground-muted">
          {note}
        </dd>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Hero and metrics
   -------------------------------------------------------------------------- */
type PageIntroProps = {
  readonly district: string;
  readonly state: string;
  readonly period: string;
  readonly unit: string;
};

type ContextRowProps = {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly value: string;
};

function ContextRow({ icon: Icon, label, value }: ContextRowProps) {
  return (
    <div className="flex items-start gap-3 border-t border-accent-foreground/15 py-3.5 first:border-t-0 first:pt-0">
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-accent-foreground/70"
        strokeWidth={1.75}
      />
      <div className="min-w-0">
        <dt className="text-xs font-medium text-accent-foreground/70">
          {label}
        </dt>
        <dd className="mt-0.5 break-words text-sm font-semibold text-accent-foreground tabular-nums">
          {value}
        </dd>
      </div>
    </div>
  );
}

function PageIntro({ district, state, period, unit }: PageIntroProps) {
  return (
    <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
      <div aria-hidden="true" className="h-1 bg-accent" />

      <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
        <div className="flex min-w-0 flex-col justify-center">
          <p className="inline-flex w-fit items-center gap-2 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground">
            <MapPin aria-hidden="true" className="size-3.5" />
            <span>
              {district} district, {state}
            </span>
          </p>

          <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
            Regional Map
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            Shows where groundwater monitoring stations are located across{" "}
            {district} district, {state}. Select a station marker to see its
            name, administrative details and its latest recorded observation.
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-accent-foreground/15 bg-accent-foreground/5 p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-accent-foreground">
            Data context
          </h3>

          <dl className="mt-4">
            <ContextRow
              icon={CalendarRange}
              label="Data period"
              value={period}
            />
            <ContextRow
              icon={Ruler}
              label="Depth unit"
              value={`${unit} (larger value = deeper water table)`}
            />
            <ContextRow
              icon={Database}
              label="Data type"
              value="Historical snapshot"
            />
          </dl>

          <p className="mt-1 border-t border-accent-foreground/15 pt-3.5 text-xs leading-relaxed text-accent-foreground/70">
            <span className="font-semibold text-accent-foreground">
              This is a station-location map.
            </span>{" "}
            It is not a water-shortage or risk map, and marker colour does not
            indicate groundwater condition. It is a historical snapshot, not
            live monitoring.
          </p>
        </div>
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
          tone="accent"
        />
        <MetricCard
          label="With usable coordinates"
          value={formatInt(plottedStations)}
          note={`${sharePercent(plottedStations, totalStations).toFixed(
            1,
          )}% of stations; shown on the map`}
          icon={LocateFixed}
          tone="success"
        />
        <MetricCard
          label="Without usable coordinates"
          value={formatInt(unplottedStations)}
          note="Not plotted; no location is estimated"
          icon={MapPinOff}
          tone="neutral"
        />
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Data limitations
   -------------------------------------------------------------------------- */
type LimitationsProps = {
  readonly unplottedStations: number;
  readonly withoutBaselineCount: number;
};

function LimitationItem({
  icon: Icon,
  title,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex gap-3 rounded-lg border border-border bg-surface-muted p-4">
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-foreground-muted"
        strokeWidth={1.75}
      />
      <div className="min-w-0">
        <p className="font-semibold text-foreground">{title}</p>
        <p className="mt-1">{children}</p>
      </div>
    </li>
  );
}

function MapLimitations({
  unplottedStations,
  withoutBaselineCount,
}: LimitationsProps) {
  if (unplottedStations <= 0 && withoutBaselineCount <= 0) return null;

  return (
    <Panel
      id="map-notes"
      title="Data coverage notes"
      description="Why some stations are not on the map, or show no latest observation."
      icon={Info}
    >
      <ul className="grid grid-cols-1 gap-3 text-sm leading-relaxed text-foreground-secondary md:grid-cols-2">
        {unplottedStations > 0 ? (
          <LimitationItem icon={MapPinOff} title="Stations not plotted">
            {formatInt(unplottedStations)} station(s) have no reading with
            valid coordinates, so they are not shown. Coordinates are never
            estimated or averaged.
          </LimitationItem>
        ) : null}
        {withoutBaselineCount > 0 ? (
          <LimitationItem icon={Database} title="Latest observation not available">
            {formatInt(withoutBaselineCount)} plotted station(s) have no
            matching baseline record, so their latest observation shows as not
            available.
          </LimitationItem>
        ) : null}
      </ul>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (static: renders instantly and never fetches data)
   -------------------------------------------------------------------------- */
const METRIC_PLACEHOLDERS = [0, 1, 2] as const;
const CONTEXT_ROW_PLACEHOLDERS = [0, 1, 2] as const;

type SkeletonBarProps = {
  readonly className: string;
  /** Use on the navy hero surface. */
  readonly onDark?: boolean;
};

function SkeletonBar({ className, onDark = false }: SkeletonBarProps) {
  return (
    <div
      aria-hidden="true"
      className={[
        "animate-pulse rounded-md motion-reduce:animate-none",
        onDark ? "bg-accent-foreground/15" : "bg-surface-muted",
        className,
      ].join(" ")}
    />
  );
}

function RegionalMapFallback() {
  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <p role="status" className="sr-only">
        Loading regional map
      </p>

      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-44 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Regional Map
            </h2>

            <div aria-hidden="true" className="mt-4 flex flex-col gap-2">
              <SkeletonBar onDark className="h-4 w-full max-w-xl" />
              <SkeletonBar onDark className="h-4 w-3/4 max-w-md" />
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-accent-foreground/15 bg-accent-foreground/5 p-5 sm:p-6">
            <div aria-hidden="true">
              <SkeletonBar onDark className="h-4 w-28" />
              <div className="mt-4 flex flex-col gap-4">
                {CONTEXT_ROW_PLACEHOLDERS.map((index) => (
                  <div key={index} className="flex items-start gap-3">
                    <SkeletonBar onDark className="size-4 shrink-0" />
                    <div className="flex flex-1 flex-col gap-2">
                      <SkeletonBar onDark className="h-3 w-28" />
                      <SkeletonBar onDark className="h-4 w-40 max-w-full" />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <p className="mt-4 border-t border-accent-foreground/15 pt-3.5 text-xs leading-relaxed text-accent-foreground/70">
              <span className="font-semibold text-accent-foreground">
                This is a station-location map.
              </span>{" "}
              It is not a water-shortage or risk map, and marker colour does
              not indicate groundwater condition.
            </p>
          </div>
        </div>
      </header>

      <div
        aria-hidden="true"
        className="grid grid-cols-1 gap-4 sm:grid-cols-3"
      >
        {METRIC_PLACEHOLDERS.map((index) => (
          <div
            key={index}
            className="flex gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm"
          >
            <SkeletonBar className="size-11 shrink-0 rounded-lg" />
            <div className="flex min-w-0 flex-1 flex-col">
              <SkeletonBar className="h-4 w-32 max-w-full" />
              <SkeletonBar className="mt-2 h-8 w-24" />
              <SkeletonBar className="mt-2 h-3 w-36 max-w-full" />
            </div>
          </div>
        ))}
      </div>

      <Panel
        id="station-locations-loading"
        title="Monitoring station locations"
        description="Recorded station coordinates with each station's latest observation."
        icon={MapPin}
        prominent
      >
        <SkeletonBar className="h-96 w-full rounded-lg sm:h-[32rem]" />
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Request-time content
   -------------------------------------------------------------------------- */
async function RegionalMapContent() {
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
        unit={unit}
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
        prominent
      >
        <div className="min-w-0">
          <StationMap points={points} unit={unit} />
        </div>
      </Panel>

      <MapLimitations
        unplottedStations={unplottedStations}
        withoutBaselineCount={withoutBaselineCount}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function RegionalMapPage() {
  return (
    <Suspense fallback={<RegionalMapFallback />}>
      <RegionalMapContent />
    </Suspense>
  );
}