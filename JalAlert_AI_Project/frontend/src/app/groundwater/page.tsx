import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  CalendarRange,
  CircleAlert,
  Database,
  Info,
  LineChart,
  MapPin,
  Ruler,
  Table,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
} from "../../lib/data/groundwater";
import { GroundwaterSeriesChart } from "../../components/dashboard/groundwater-series-chart";
import type { ChartReading } from "../../components/dashboard/groundwater-series-chart";
import type {
  GroundwaterReading,
  GroundwaterSummary,
} from "../../lib/types/groundwater";

/* ---------------------------------------------------------------------------
   Formatting helpers (presentation only)
   -------------------------------------------------------------------------- */
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const NOT_RECORDED = "Not recorded";

function formatInt(value: number): string {
  return value.toLocaleString("en-US");
}

/** "2021-01-10" -> "10 Jan 2021". Any other string is shown exactly as stored. */
function formatIsoDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  return `${Number(match[3])} ${MONTHS[month - 1]} ${match[1]}`;
}

/** \u2013 is an en dash; the escape avoids any file-encoding (mojibake) issue. */
function formatPeriod(range: GroundwaterSummary["date_range"]): string {
  return `${formatIsoDate(range.start)} \u2013 ${formatIsoDate(range.end)}`;
}

function formatGeneratedAt(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/* ---------------------------------------------------------------------------
   Derived station view
   Grouping and min/max only: every value shown is an actual recorded reading.
   Nothing is averaged, estimated or interpolated here.
   -------------------------------------------------------------------------- */
type StationRow = {
  readonly stationId: string;
  readonly name: string;
  readonly tehsil: string;
  readonly block: string | null;
  readonly count: number;
  readonly firstDate: string;
  readonly latestDate: string;
  readonly latestDepth: number;
  readonly minDepth: number;
  readonly maxDepth: number;
};

function buildStationRows(
  readings: readonly GroundwaterReading[],
): StationRow[] {
  const rows = new Map<string, StationRow>();

  for (const r of readings) {
    const existing = rows.get(r.station_id);
    if (!existing) {
      rows.set(r.station_id, {
        stationId: r.station_id,
        name: r.Station,
        tehsil: r.Tehsil,
        block: r.Block,
        count: 1,
        firstDate: r.record_date,
        latestDate: r.record_date,
        latestDepth: r.groundwater_level_m_bgl,
        minDepth: r.groundwater_level_m_bgl,
        maxDepth: r.groundwater_level_m_bgl,
      });
      continue;
    }

    // ISO YYYY-MM-DD strings sort chronologically. Descriptive fields follow
    // the station's most recent reading.
    const isLatest = r.record_date >= existing.latestDate;
    rows.set(r.station_id, {
      stationId: existing.stationId,
      name: isLatest ? r.Station : existing.name,
      tehsil: isLatest ? r.Tehsil : existing.tehsil,
      block: isLatest ? r.Block : existing.block,
      count: existing.count + 1,
      firstDate:
        r.record_date < existing.firstDate ? r.record_date : existing.firstDate,
      latestDate: isLatest ? r.record_date : existing.latestDate,
      latestDepth: isLatest
        ? r.groundwater_level_m_bgl
        : existing.latestDepth,
      minDepth: Math.min(existing.minDepth, r.groundwater_level_m_bgl),
      maxDepth: Math.max(existing.maxDepth, r.groundwater_level_m_bgl),
    });
  }

  return [...rows.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name) || a.stationId.localeCompare(b.stationId),
  );
}

function observedDepthRange(
  readings: readonly GroundwaterReading[],
): { min: number; max: number } | null {
  if (readings.length === 0) return null;
  let min = readings[0].groundwater_level_m_bgl;
  let max = min;
  for (const r of readings) {
    if (r.groundwater_level_m_bgl < min) min = r.groundwater_level_m_bgl;
    if (r.groundwater_level_m_bgl > max) max = r.groundwater_level_m_bgl;
  }
  return { min, max };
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
  readonly compact?: boolean;
};

function MetricCard({
  label,
  value,
  note,
  icon: Icon,
  tone,
  compact = false,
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
        <dd
          className={[
            "mt-1 break-words font-semibold tracking-tight text-foreground tabular-nums",
            compact ? "text-xl leading-8" : "text-3xl",
          ].join(" ")}
        >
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
   Sections
   -------------------------------------------------------------------------- */
type IntroProps = {
  readonly district: string;
  readonly state: string;
  readonly unit: string;
  readonly period: string;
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

function GroundwaterIntro({ district, state, unit, period }: IntroProps) {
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
            Groundwater Levels
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            Historical groundwater-level observations recorded at monitoring
            stations across {district} district, {state}. Depths are reported
            in {unit}. Larger values mean a deeper water table.
          </p>
        </div>

        <div className="min-w-0 rounded-lg border border-accent-foreground/15 bg-accent-foreground/5 p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-accent-foreground">
            Data context
          </h3>

          <dl className="mt-4">
            <ContextRow
              icon={CalendarRange}
              label="Observation period"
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
            Historical snapshot, not live monitoring.
          </p>
        </div>
      </div>
    </header>
  );
}

type SnapshotMetricsProps = {
  readonly stations: number;
  readonly validObservations: number;
  readonly depthRange: { min: number; max: number } | null;
  readonly unit: string;
  readonly period: string;
};

function SnapshotMetrics({
  stations,
  validObservations,
  depthRange,
  unit,
  period,
}: SnapshotMetricsProps) {
  return (
    <section aria-labelledby="groundwater-metrics-heading">
      <h3 id="groundwater-metrics-heading" className="sr-only">
        Snapshot metrics
      </h3>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Monitoring stations"
          value={formatInt(stations)}
          note="Stations represented in the dataset"
          icon={MapPin}
          tone="accent"
        />
        <MetricCard
          label="Valid observations"
          value={formatInt(validObservations)}
          note="Records with a groundwater level"
          icon={Activity}
          tone="success"
        />
        <MetricCard
          label="Recorded depth range"
          value={
            depthRange
              ? `${depthRange.min.toFixed(2)} \u2013 ${depthRange.max.toFixed(2)}`
              : "Not available"
          }
          note={`${unit}, lowest to highest recorded value across all stations`}
          icon={LineChart}
          tone="neutral"
          compact
        />
        <MetricCard
          label="Observation period"
          value={period}
          note="First to last observation date"
          icon={CalendarRange}
          tone="accent"
          compact
        />
      </dl>
    </section>
  );
}

type ReadingGuideProps = {
  readonly unit: string;
  readonly period: string;
  readonly generatedAt: string | null;
};

function GuideItem({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="rounded-lg border border-border bg-surface-muted p-4">
      <span className="block font-semibold text-foreground">{title}</span>
      <span className="mt-1 block">{children}</span>
    </li>
  );
}

function ReadingGuide({ unit, period, generatedAt }: ReadingGuideProps) {
  return (
    <Panel
      id="reading-guide"
      title="How to read these observations"
      description="What the values mean, and what this page does not show."
      icon={Info}
    >
      <ul className="grid grid-cols-1 gap-3 text-sm leading-relaxed text-foreground-secondary md:grid-cols-2">
        <GuideItem title="Unit">
          Groundwater depth is measured in {unit}, metres below ground level.
        </GuideItem>
        <GuideItem title="Direction">
          A higher {unit} value means the water table is deeper below the
          surface. A lower value means it is closer to the surface.
        </GuideItem>
        <GuideItem title="Historical, not live">
          Values are recorded observations from {period}.{" "}
          {generatedAt
            ? `The data snapshot was generated ${formatGeneratedAt(generatedAt)}. `
            : "The API does not provide a generation timestamp. "}
          These are not real-time monitoring data.
        </GuideItem>
        <GuideItem title="Irregular observations">
          Stations are not necessarily observed on a fixed schedule. Points are
          plotted at their recorded dates and nothing is estimated between
          them.
        </GuideItem>
      </ul>
      <div className="mt-4 flex gap-3 rounded-lg border border-warning/30 bg-warning-soft p-3.5">
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warning"
        />
        <p className="text-sm text-foreground-secondary">
          This page shows recorded observations only. It does not predict
          groundwater levels or water shortage.
        </p>
      </div>
    </Panel>
  );
}

type StationObservationsProps = {
  readonly rows: readonly StationRow[];
  readonly unit: string;
  readonly totalStations: number;
};

const TH_BASE =
  "border-b border-border-strong bg-surface-muted px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary whitespace-nowrap";
const TD_BASE = "border-b border-border px-4 py-3 align-middle";

function StationObservations({
  rows,
  unit,
  totalStations,
}: StationObservationsProps) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border-strong bg-surface-muted px-6 py-8 text-center text-sm text-foreground-secondary">
        No station observations are available in this snapshot.
      </p>
    );
  }

  const withoutReadings = totalStations - rows.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
        <table className="w-full min-w-[60rem] border-separate border-spacing-0 text-left text-xs">
          <caption className="sr-only">
            Recorded groundwater observations by station, depth in {unit}
          </caption>
          <thead className="sticky top-0 z-10">
            <tr>
              <th scope="col" className={TH_BASE}>
                Station
              </th>
              <th scope="col" className={TH_BASE}>
                Station ID
              </th>
              <th scope="col" className={TH_BASE}>
                Tehsil
              </th>
              <th scope="col" className={TH_BASE}>
                Block
              </th>
              <th scope="col" className={[TH_BASE, "text-right"].join(" ")}>
                Observations
              </th>
              <th scope="col" className={TH_BASE}>
                First observation
              </th>
              <th scope="col" className={TH_BASE}>
                Latest observation
              </th>
              <th scope="col" className={[TH_BASE, "text-right"].join(" ")}>
                Latest depth ({unit})
              </th>
              <th scope="col" className={[TH_BASE, "text-right"].join(" ")}>
                Recorded range ({unit})
              </th>
            </tr>
          </thead>
          <tbody className="text-foreground [&>tr:last-child>*]:border-b-0 [&>tr:hover]:bg-surface-muted">
            {rows.map((row) => (
              <tr key={row.stationId}>
                <th
                  scope="row"
                  className={[
                    TD_BASE,
                    "text-left text-sm font-semibold text-foreground",
                  ].join(" ")}
                >
                  {row.name}
                </th>
                <td className={TD_BASE}>
                  <span className="inline-block rounded bg-surface-muted px-1.5 py-0.5 font-medium tabular-nums text-foreground-secondary">
                    {row.stationId}
                  </span>
                </td>
                <td className={TD_BASE}>{row.tehsil}</td>
                <td
                  className={[
                    TD_BASE,
                    row.block === null ? "text-foreground-muted" : "",
                  ].join(" ")}
                >
                  {row.block ?? NOT_RECORDED}
                </td>
                <td className={[TD_BASE, "text-right tabular-nums"].join(" ")}>
                  {formatInt(row.count)}
                </td>
                <td
                  className={[
                    TD_BASE,
                    "whitespace-nowrap tabular-nums text-foreground-secondary",
                  ].join(" ")}
                >
                  {formatIsoDate(row.firstDate)}
                </td>
                <td
                  className={[
                    TD_BASE,
                    "whitespace-nowrap tabular-nums text-foreground-secondary",
                  ].join(" ")}
                >
                  {formatIsoDate(row.latestDate)}
                </td>
                <td
                  className={[
                    TD_BASE,
                    "text-right text-sm font-semibold tabular-nums",
                  ].join(" ")}
                >
                  {row.latestDepth.toFixed(2)}
                </td>
                <td
                  className={[
                    TD_BASE,
                    "whitespace-nowrap text-right tabular-nums text-foreground-secondary",
                  ].join(" ")}
                >
                  {row.minDepth === row.maxDepth
                    ? row.minDepth.toFixed(2)
                    : `${row.minDepth.toFixed(2)} \u2013 ${row.maxDepth.toFixed(2)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-xs leading-relaxed text-foreground-muted">
        {formatInt(rows.length)} stations with at least one valid reading.
        {withoutReadings > 0
          ? ` ${formatInt(withoutReadings)} of ${formatInt(
              totalStations,
            )} monitoring stations have no valid groundwater-level value in this snapshot.`
          : ""}{" "}
        Every figure is a recorded observation; larger values mean a deeper
        water table. Stations are identified by Station ID.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (static: renders instantly and never fetches data)
   -------------------------------------------------------------------------- */
const METRIC_PLACEHOLDERS = [0, 1, 2, 3] as const;
const CONTEXT_ROW_PLACEHOLDERS = [0, 1, 2] as const;
const GUIDE_PLACEHOLDERS = [0, 1, 2, 3] as const;
const TABLE_ROW_PLACEHOLDERS = [0, 1, 2, 3, 4, 5] as const;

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

function GroundwaterFallback() {
  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <p role="status" className="sr-only">
        Loading groundwater levels
      </p>

      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-44 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Groundwater Levels
            </h2>

            <div aria-hidden="true" className="mt-4 flex flex-col gap-2">
              <SkeletonBar onDark className="h-4 w-full max-w-xl" />
              <SkeletonBar onDark className="h-4 w-3/4 max-w-md" />
            </div>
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
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {METRIC_PLACEHOLDERS.map((index) => (
          <div
            key={index}
            className="flex gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm"
          >
            <SkeletonBar className="size-11 shrink-0 rounded-lg" />
            <div className="flex min-w-0 flex-1 flex-col">
              <SkeletonBar className="h-4 w-28 max-w-full" />
              <SkeletonBar className="mt-2 h-8 w-24" />
              <SkeletonBar className="mt-2 h-3 w-36 max-w-full" />
            </div>
          </div>
        ))}
      </div>

      <Panel
        id="groundwater-series-loading"
        title="Groundwater levels over time"
        description="Recorded historical observations by station. Larger values mean a deeper water table."
        icon={LineChart}
        prominent
      >
        <SkeletonBar className="h-72 w-full rounded-lg sm:h-96" />
      </Panel>

      <Panel
        id="reading-guide-loading"
        title="How to read these observations"
        description="What the values mean, and what this page does not show."
        icon={Info}
      >
        <div
          aria-hidden="true"
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
        >
          {GUIDE_PLACEHOLDERS.map((index) => (
            <SkeletonBar key={index} className="h-24 w-full rounded-lg" />
          ))}
        </div>
      </Panel>

      <Panel
        id="station-observations-loading"
        title="Station-wise observations"
        description="Recorded observation history for each station, identified by Station ID."
        icon={Table}
      >
        <div aria-hidden="true" className="flex flex-col gap-2">
          <SkeletonBar className="h-10 w-full rounded-lg" />
          {TABLE_ROW_PLACEHOLDERS.map((index) => (
            <SkeletonBar key={index} className="h-9 w-full" />
          ))}
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Request-time content
   -------------------------------------------------------------------------- */
async function GroundwaterContent() {
  const [readingsPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getGroundwaterSummary(),
  ]);

  const { metadata, readings } = readingsPayload;
  const unit = metadata.groundwater_level_unit;
  const period = formatPeriod(summary.date_range);

  const stationRows = buildStationRows(readings);
  const depthRange = observedDepthRange(readings);

  // Serializable subset passed to the client chart component.
  const chartReadings: ChartReading[] = readings.map(
    ({ station_id, Station, record_date, groundwater_level_m_bgl }) => ({
      station_id,
      Station,
      record_date,
      groundwater_level_m_bgl,
    }),
  );

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <GroundwaterIntro
        district={metadata.district}
        state={metadata.state}
        unit={unit}
        period={period}
      />

      <SnapshotMetrics
        stations={summary.unique_stations}
        validObservations={summary.valid_observations}
        depthRange={depthRange}
        unit={unit}
        period={period}
      />

      <Panel
        id="groundwater-series"
        title="Groundwater levels over time"
        description={`Recorded historical observations by station, depth in ${unit}. Larger values mean a deeper water table.`}
        icon={LineChart}
        prominent
      >
        <GroundwaterSeriesChart readings={chartReadings} unit={unit} />
      </Panel>

      <ReadingGuide
        unit={unit}
        period={period}
        generatedAt={metadata.generated_at}
      />

      <Panel
        id="station-observations"
        title="Station-wise observations"
        description="Recorded observation history for each station, identified by Station ID."
        icon={Table}
      >
        <StationObservations
          rows={stationRows}
          unit={unit}
          totalStations={summary.unique_stations}
        />
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function GroundwaterPage() {
  return (
    <Suspense fallback={<GroundwaterFallback />}>
      <GroundwaterContent />
    </Suspense>
  );
}