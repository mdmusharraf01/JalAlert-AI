// src/app/stations/page.tsx
import type { ReactNode } from "react";
import {
  CalendarRange,
  CircleAlert,
  Database,
  Info,
  MapPin,
  ShieldCheck,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
  getStationBaselines,
} from "../../lib/data/groundwater";
import type {
  BaselineStatus,
  GroundwaterMetadata,
  GroundwaterReading,
  GroundwaterSummary,
  StationBaseline,
} from "../../lib/types/groundwater";

/* ---------------------------------------------------------------------------
   Formatting helpers
   -------------------------------------------------------------------------- */
const NOT_AVAILABLE = "Not available";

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

function formatLevel(value: number | null): string | null {
  return value === null ? null : value.toFixed(2);
}

function sharePercent(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

function textOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value.trim() === "" ? null : value;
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
   Station directory (one row per unique station_id)
   -------------------------------------------------------------------------- */
type DirectoryRow = {
  readonly station_id: string;
  readonly name: string | null;
  readonly district: string | null;
  readonly block: string | null;
  readonly village: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  /** from the baseline record's latest_observed_date */
  readonly latestObservedDate: string | null;
  /** from the baseline record's latest_observed_level_m_bgl */
  readonly latestObservedLevel: number | null;
  readonly observationCount: number | null;
  readonly status: BaselineStatus | null;
};

type Directory = {
  readonly rows: readonly DirectoryRow[];
  readonly availableCount: number;
  readonly insufficientCount: number;
  /** stations with no baseline record (status unknown) */
  readonly withoutBaselineCount: number;
  /** stations with no reading (no location details) */
  readonly withoutReadingCount: number;
};

function buildDirectory(
  readings: readonly GroundwaterReading[],
  baselines: readonly StationBaseline[],
): Directory {
  // Exact station_id keys only; station names are never used to join.
  const baselineById = new Map<string, StationBaseline>();
  for (const baseline of baselines) {
    baselineById.set(baseline.station_id, baseline);
  }

  // Readings repeat per station: the first reading for each station_id supplies
  // its name and location fields. Coordinates are used exactly as stored.
  const readingById = new Map<string, GroundwaterReading>();
  for (const reading of readings) {
    if (!readingById.has(reading.station_id)) {
      readingById.set(reading.station_id, reading);
    }
  }

  // One entry per unique station_id across both sources.
  const stationIds = new Set<string>();
  for (const baseline of baselines) stationIds.add(baseline.station_id);
  for (const stationId of readingById.keys()) stationIds.add(stationId);

  const rows: DirectoryRow[] = [];
  let availableCount = 0;
  let insufficientCount = 0;
  let withoutBaselineCount = 0;
  let withoutReadingCount = 0;

  for (const stationId of stationIds) {
    const reading = readingById.get(stationId);
    const baseline = baselineById.get(stationId);

    if (reading === undefined) withoutReadingCount += 1;
    if (baseline === undefined) withoutBaselineCount += 1;
    else if (baseline.status === "ok") availableCount += 1;
    else insufficientCount += 1;

    rows.push({
      station_id: stationId,
      name: textOrNull(reading?.Station),
      district: textOrNull(reading?.District),
      block: textOrNull(reading?.Block),
      village: textOrNull(reading?.Village),
      latitude: reading?.Latitude ?? null,
      longitude: reading?.Longitude ?? null,
      latestObservedDate: baseline?.latest_observed_date ?? null,
      latestObservedLevel: baseline?.latest_observed_level_m_bgl ?? null,
      observationCount: baseline?.observation_count ?? null,
      status: baseline?.status ?? null,
    });
  }

  rows.sort(
    (a, b) =>
      (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") ||
      a.station_id.localeCompare(b.station_id),
  );

  return {
    rows,
    availableCount,
    insufficientCount,
    withoutBaselineCount,
    withoutReadingCount,
  };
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

/** Cell content that renders a muted "Not available" for null values. */
function Value({ children }: { readonly children: ReactNode | null }) {
  if (children === null) {
    return <span className="text-foreground-muted">{NOT_AVAILABLE}</span>;
  }
  return <>{children}</>;
}

function StatusBadge({ status }: { readonly status: BaselineStatus | null }) {
  if (status === null) {
    return <span className="text-foreground-muted">{NOT_AVAILABLE}</span>;
  }

  const isOk = status === "ok";
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 font-medium",
        isOk ? "bg-accent-soft text-accent" : "bg-warning-soft text-warning",
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className={[
          "size-1.5 shrink-0 rounded-full",
          isOk ? "bg-accent" : "bg-warning",
        ].join(" ")}
      />
      {isOk ? "Baseline available" : "Insufficient history"}
    </span>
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
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Station Directory
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
          A reference list of every groundwater monitoring station in {district}{" "}
          district, {state}: where it is, when it was last observed, and
          whether enough history exists for a baseline estimate.
        </p>
      </div>

      <p className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground-secondary">
        <CalendarRange aria-hidden="true" className="size-3.5 text-accent" />
        <span>Data period: {period}</span>
      </p>
    </header>
  );
}

type DirectoryMetricsProps = {
  readonly totalStations: number;
  readonly availableCount: number;
  readonly insufficientCount: number;
  readonly minHistory: number;
};

function DirectoryMetrics({
  totalStations,
  availableCount,
  insufficientCount,
  minHistory,
}: DirectoryMetricsProps) {
  return (
    <section aria-labelledby="directory-metrics-heading">
      <h3 id="directory-metrics-heading" className="sr-only">
        Station directory metrics
      </h3>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          label="Monitoring stations"
          value={formatInt(totalStations)}
          note="Unique station IDs in this directory"
          icon={MapPin}
        />
        <MetricCard
          label="Baseline available"
          value={formatInt(availableCount)}
          note={`${sharePercent(availableCount, totalStations).toFixed(
            1,
          )}% of stations (status ok)`}
          icon={ShieldCheck}
        />
        <MetricCard
          label="Insufficient history"
          value={formatInt(insufficientCount)}
          note={`${sharePercent(insufficientCount, totalStations).toFixed(
            1,
          )}% of stations; fewer than ${formatInt(minHistory)} valid observations`}
          icon={CircleAlert}
        />
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Baseline explanation
   -------------------------------------------------------------------------- */
type BaselineNoteProps = {
  readonly forecastMethod: string;
  readonly minHistory: number;
  readonly disclaimer: string;
};

function BaselineNote({
  forecastMethod,
  minHistory,
  disclaimer,
}: BaselineNoteProps) {
  return (
    <div className="flex gap-3 rounded-lg border border-border bg-warning-soft p-3.5">
      <CircleAlert
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-warning"
      />
      <div className="text-sm leading-relaxed text-foreground-secondary">
        <p>
          <span className="font-semibold text-foreground">
            Baseline status refers to a historical-mean estimate, not a
            validated future forecast.
          </span>{" "}
          Where a station has at least {formatInt(minHistory)} valid
          observations, the baseline is the mean of its past readings (method:{" "}
          <span className="font-medium text-foreground">{forecastMethod}</span>
          ). &ldquo;Insufficient history&rdquo; means the station has fewer
          observations than that, so no estimate is produced. Neither status is
          a water-shortage or risk indicator.
        </p>
        <p className="mt-2 text-xs">{disclaimer}</p>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Directory table
   -------------------------------------------------------------------------- */
const TH = "whitespace-nowrap px-3 py-2.5 font-medium";
const TD = "px-3 py-2.5 align-top";

type DirectoryTableProps = {
  readonly rows: readonly DirectoryRow[];
  readonly unit: string;
};

function DirectoryTable({ rows, unit }: DirectoryTableProps) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-sm text-foreground-muted">
        No station records are available.
      </p>
    );
  }

  return (
    <div
      role="region"
      aria-label="Station directory table; scrolls horizontally on small screens"
      tabIndex={0}
      className="max-h-[40rem] overflow-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <table className="w-full min-w-[72rem] border-collapse text-left text-xs">
        <caption className="sr-only">
          Monitoring stations with location details, latest observation and
          baseline status. Groundwater levels are in {unit}.
        </caption>

        <thead className="sticky top-0 z-10 bg-surface-muted text-foreground-secondary">
          <tr>
            <th scope="col" className={TH}>Station name</th>
            <th scope="col" className={TH}>Station ID</th>
            <th scope="col" className={TH}>District</th>
            <th scope="col" className={TH}>Block</th>
            <th scope="col" className={TH}>Village</th>
            <th scope="col" className={`${TH} text-right`}>Latitude</th>
            <th scope="col" className={`${TH} text-right`}>Longitude</th>
            <th scope="col" className={TH}>Latest observed date</th>
            <th scope="col" className={`${TH} text-right`}>
              Latest observed level ({unit})
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Historical observations
            </th>
            <th scope="col" className={TH}>Baseline status</th>
          </tr>
        </thead>

        <tbody className="text-foreground">
          {rows.map((row) => (
            <tr key={row.station_id} className="border-t border-border">
              <th scope="row" className={`${TD} min-w-[12rem] font-medium`}>
                {row.name === null ? (
                  <span className="font-normal text-foreground-muted">
                    Name not in readings
                  </span>
                ) : (
                  row.name
                )}
              </th>
              <td className={`${TD} whitespace-nowrap text-foreground-muted`}>
                {row.station_id}
              </td>
              <td className={TD}>
                <Value>{row.district}</Value>
              </td>
              <td className={TD}>
                <Value>{row.block}</Value>
              </td>
              <td className={TD}>
                <Value>{row.village}</Value>
              </td>
              <td className={`${TD} text-right tabular-nums`}>
                <Value>{row.latitude === null ? null : String(row.latitude)}</Value>
              </td>
              <td className={`${TD} text-right tabular-nums`}>
                <Value>
                  {row.longitude === null ? null : String(row.longitude)}
                </Value>
              </td>
              <td className={`${TD} whitespace-nowrap`}>
                <Value>
                  {row.latestObservedDate === null
                    ? null
                    : formatIsoDate(row.latestObservedDate)}
                </Value>
              </td>
              <td className={`${TD} text-right tabular-nums`}>
                <Value>{formatLevel(row.latestObservedLevel)}</Value>
              </td>
              <td className={`${TD} text-right tabular-nums`}>
                <Value>
                  {row.observationCount === null
                    ? null
                    : formatInt(row.observationCount)}
                </Value>
              </td>
              <td className={TD}>
                <StatusBadge status={row.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default async function StationsPage() {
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

  const directory = buildDirectory(
    readingsPayload.readings,
    baselinesPayload.stations,
  );

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageIntro
        district={readingsMeta.district}
        state={readingsMeta.state}
        period={period}
      />

      <DirectoryMetrics
        totalStations={directory.rows.length}
        availableCount={directory.availableCount}
        insufficientCount={directory.insufficientCount}
        minHistory={baselineMeta.min_history}
      />

      <Panel
        id="station-directory"
        title="All monitoring stations"
        description={`One row per station ID. Levels are in ${unit}: larger values mean a deeper water table.`}
        icon={Database}
      >
        <div className="flex flex-col gap-4">
          <BaselineNote
            forecastMethod={baselineMeta.forecast_method}
            minHistory={baselineMeta.min_history}
            disclaimer={baselineMeta.disclaimer}
          />

          <DirectoryTable rows={directory.rows} unit={unit} />

          <div className="flex gap-2.5 text-xs leading-relaxed text-foreground-muted">
            <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <div className="space-y-1">
              <p>
                Latest observed date and level come from each station&apos;s
                baseline record and are recorded observations, not estimates.
                The historical-mean baseline value itself is not shown here.
                &ldquo;{NOT_AVAILABLE}&rdquo; means the value is null or missing
                in the snapshot; nothing is estimated or replaced with zero.
                Coordinates are shown exactly as recorded.
              </p>
              {directory.withoutBaselineCount > 0 ? (
                <p>
                  {formatInt(directory.withoutBaselineCount)} station(s) have no
                  baseline record, so their observation fields and status are
                  not available.
                </p>
              ) : null}
              {directory.withoutReadingCount > 0 ? (
                <p>
                  {formatInt(directory.withoutReadingCount)} station(s) have no
                  reading, so their name and location details are not
                  available.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </Panel>
    </div>
  );
}