// src/app/stations/page.tsx
import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  CalendarRange,
  CircleAlert,
  Database,
  Info,
  MapPin,
  Ruler,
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
   Building blocks (same token classes as the redesigned pages)
   -------------------------------------------------------------------------- */
type PanelProps = {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly icon: LucideIcon;
  readonly children: ReactNode;
  readonly className?: string;
  /** Larger padding and title for the primary data section. */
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

type MetricTone = "accent" | "neutral" | "success" | "warning";

const METRIC_CHIP: Record<MetricTone, string> = {
  accent: "bg-accent-soft text-accent",
  neutral: "bg-surface-muted text-foreground-secondary",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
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
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-medium",
        isOk
          ? "border-accent/20 bg-accent-soft text-accent"
          : "border-warning/30 bg-warning-soft text-warning",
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
            Station Directory
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            A reference list of every groundwater monitoring station in{" "}
            {district} district, {state}: where it is, when it was last
            observed, and whether enough history exists for a baseline
            estimate.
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
            Historical snapshot, not live monitoring. Observation values are
            recorded readings, not predictions.
          </p>
        </div>
      </div>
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
          tone="accent"
        />
        <MetricCard
          label="Baseline available"
          value={formatInt(availableCount)}
          note={`${sharePercent(availableCount, totalStations).toFixed(
            1,
          )}% of stations (status ok)`}
          icon={ShieldCheck}
          tone="success"
        />
        <MetricCard
          label="Insufficient history"
          value={formatInt(insufficientCount)}
          note={`${sharePercent(insufficientCount, totalStations).toFixed(
            1,
          )}% of stations; fewer than ${formatInt(minHistory)} valid observations`}
          icon={CircleAlert}
          tone="warning"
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
    <div className="flex gap-3 rounded-lg border border-warning/30 bg-warning-soft p-4">
      <CircleAlert
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-warning"
      />
      <div className="min-w-0 text-sm leading-relaxed text-foreground-secondary">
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
const TH =
  "whitespace-nowrap border-b border-border-strong bg-surface-muted px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary";
const TD = "border-b border-border px-4 py-3 align-middle";

type DirectoryTableProps = {
  readonly rows: readonly DirectoryRow[];
  readonly unit: string;
};

function DirectoryTable({ rows, unit }: DirectoryTableProps) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border-strong bg-surface-muted px-6 py-8 text-center text-sm text-foreground-secondary">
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
      <table className="w-full min-w-[72rem] border-separate border-spacing-0 text-left text-xs">
        <caption className="sr-only">
          Monitoring stations with location details, latest observation and
          baseline status. Groundwater levels are in {unit}.
        </caption>

        <thead className="sticky top-0 z-10">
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

        <tbody className="text-foreground [&>tr:hover]:bg-surface-muted [&>tr:last-child>*]:border-b-0">
          {rows.map((row) => (
            <tr key={row.station_id}>
              <th
                scope="row"
                className={`${TD} min-w-[12rem] text-left text-sm font-semibold text-foreground`}
              >
                {row.name === null ? (
                  <span className="text-xs font-normal text-foreground-muted">
                    Name not in readings
                  </span>
                ) : (
                  row.name
                )}
              </th>
              <td className={`${TD} whitespace-nowrap`}>
                <span className="inline-block rounded bg-surface-muted px-1.5 py-0.5 font-medium tabular-nums text-foreground-secondary">
                  {row.station_id}
                </span>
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
              <td
                className={`${TD} text-right tabular-nums text-foreground-secondary`}
              >
                <Value>{row.latitude === null ? null : String(row.latitude)}</Value>
              </td>
              <td
                className={`${TD} text-right tabular-nums text-foreground-secondary`}
              >
                <Value>
                  {row.longitude === null ? null : String(row.longitude)}
                </Value>
              </td>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>
                <Value>
                  {row.latestObservedDate === null
                    ? null
                    : formatIsoDate(row.latestObservedDate)}
                </Value>
              </td>
              <td
                className={`${TD} text-right text-sm font-semibold tabular-nums`}
              >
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
   Data notes
   -------------------------------------------------------------------------- */
type DataNotesProps = {
  readonly withoutBaselineCount: number;
  readonly withoutReadingCount: number;
};

function DataNotes({
  withoutBaselineCount,
  withoutReadingCount,
}: DataNotesProps) {
  return (
    <div className="flex gap-3 rounded-lg border border-border bg-surface-muted p-4 text-xs leading-relaxed text-foreground-muted">
      <Info
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-foreground-muted"
      />
      <div className="min-w-0 space-y-2">
        <p>
          <span className="font-semibold text-foreground-secondary">
            What the columns show.{" "}
          </span>
          Latest observed date and level come from each station&apos;s baseline
          record and are recorded observations, not estimates. The
          historical-mean baseline value itself is not shown here. Coordinates
          are shown exactly as recorded.
        </p>
        <p>
          <span className="font-semibold text-foreground-secondary">
            Missing values.{" "}
          </span>
          &ldquo;{NOT_AVAILABLE}&rdquo; means the value is null or missing in
          the snapshot; nothing is estimated or replaced with zero.
        </p>
        <p>
          <span className="font-semibold text-foreground-secondary">
            Status counts.{" "}
          </span>
          &ldquo;Baseline available&rdquo; and &ldquo;Insufficient
          history&rdquo; count only stations that have a baseline record, so
          together they do not necessarily account for every station. A station
          with no baseline record shows &ldquo;{NOT_AVAILABLE}&rdquo; as its
          status, which is different from insufficient history.
        </p>
        {withoutBaselineCount > 0 ? (
          <p>
            <span className="font-semibold text-foreground-secondary">
              No baseline record.{" "}
            </span>
            {formatInt(withoutBaselineCount)} station(s) have no baseline
            record, so their observation fields and status are not available.
          </p>
        ) : null}
        {withoutReadingCount > 0 ? (
          <p>
            <span className="font-semibold text-foreground-secondary">
              No reading.{" "}
            </span>
            {formatInt(withoutReadingCount)} station(s) have no reading, so
            their name and location details are not available.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (static: no data access)
   -------------------------------------------------------------------------- */
const METRIC_PLACEHOLDERS = [0, 1, 2] as const;
const CONTEXT_ROW_PLACEHOLDERS = [0, 1, 2] as const;
const SKELETON_ROW_COUNT = 8;
const SKELETON_COLUMN_COUNT = 11;

type SkeletonBarProps = {
  readonly className: string;
  /** Use on the navy hero surface. */
  readonly onDark?: boolean;
  /** Slightly stronger fill for table header bars. */
  readonly strong?: boolean;
};

function SkeletonBar({
  className,
  onDark = false,
  strong = false,
}: SkeletonBarProps) {
  let tone = "bg-surface-muted";
  if (onDark) tone = "bg-accent-foreground/15";
  else if (strong) tone = "bg-border";

  return (
    <div
      aria-hidden="true"
      className={[
        "animate-pulse rounded-md motion-reduce:animate-none",
        tone,
        className,
      ].join(" ")}
    />
  );
}

function SkeletonTable() {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="min-w-[72rem] overflow-hidden">
        <div className="flex gap-4 bg-surface-muted px-4 py-3.5">
          {Array.from({ length: SKELETON_COLUMN_COUNT }, (_, index) => (
            <SkeletonBar key={index} strong className="h-3 flex-1" />
          ))}
        </div>

        {Array.from({ length: SKELETON_ROW_COUNT }, (_, rowIndex) => (
          <div
            key={rowIndex}
            className="flex gap-4 border-t border-border px-4 py-3.5"
          >
            {Array.from({ length: SKELETON_COLUMN_COUNT }, (_, columnIndex) => (
              <SkeletonBar key={columnIndex} className="h-3 flex-1" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function StationsFallback() {
  return (
    <div className="flex flex-col gap-6 lg:gap-8" aria-busy="true">
      <p role="status" className="sr-only">
        Loading station directory…
      </p>

      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-44 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Station Directory
            </h2>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
              A reference list of every groundwater monitoring station: where
              it is, when it was last observed, and whether enough history
              exists for a baseline estimate.
            </p>
          </div>

          <div
            aria-hidden="true"
            className="min-w-0 rounded-lg border border-accent-foreground/15 bg-accent-foreground/5 p-5 sm:p-6"
          >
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
              <SkeletonBar className="mt-2 h-8 w-20" />
              <SkeletonBar className="mt-2 h-3 w-3/4" />
            </div>
          </div>
        ))}
      </div>

      <Panel
        id="station-directory-loading"
        title="All monitoring stations"
        description="One row per station ID. Larger values mean a deeper water table."
        icon={Database}
        prominent
      >
        <div aria-hidden="true" className="flex flex-col gap-4">
          <SkeletonBar className="h-20 w-full rounded-lg" />
          <SkeletonTable />
          <SkeletonBar className="h-24 w-full rounded-lg" />
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page content (async data access lives here, behind Suspense)
   -------------------------------------------------------------------------- */
async function StationsContent() {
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
        unit={unit}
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
        prominent
      >
        <div className="flex flex-col gap-5">
          <BaselineNote
            forecastMethod={baselineMeta.forecast_method}
            minHistory={baselineMeta.min_history}
            disclaimer={baselineMeta.disclaimer}
          />

          <DirectoryTable rows={directory.rows} unit={unit} />

          <DataNotes
            withoutBaselineCount={directory.withoutBaselineCount}
            withoutReadingCount={directory.withoutReadingCount}
          />
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function StationsPage() {
  return (
    <Suspense fallback={<StationsFallback />}>
      <StationsContent />
    </Suspense>
  );
}