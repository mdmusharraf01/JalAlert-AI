import type { ReactNode } from "react";
import {
  Activity,
  CalendarRange,
  CircleAlert,
  Database,
  Info,
  LineChart,
  MapPin,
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
   Building blocks (same markup and classes as the Overview page; kept local
   because the Overview page does not export them and must not be modified)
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
  readonly compact?: boolean;
};

function MetricCard({
  label,
  value,
  note,
  icon: Icon,
  compact = false,
}: MetricCardProps) {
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
      <dd
        className={[
          "mt-3 font-semibold tracking-tight text-foreground tabular-nums",
          compact ? "text-lg leading-8" : "text-3xl",
        ].join(" ")}
      >
        {value}
      </dd>
      <p className="mt-1 text-xs text-foreground-muted">{note}</p>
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

function GroundwaterIntro({ district, state, unit, period }: IntroProps) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Groundwater Levels
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
          Historical groundwater-level observations recorded at monitoring
          stations across {district} district, {state}. Depths are reported in{" "}
          {unit}. Larger values mean a deeper water table.
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:items-end">
        <p className="inline-flex w-fit items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground-secondary">
          <CalendarRange
            aria-hidden="true"
            className="size-3.5 text-accent"
          />
          <span>Observation period: {period}</span>
        </p>
        <p className="inline-flex w-fit items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground-secondary">
          <Database aria-hidden="true" className="size-3.5 text-accent" />
          <span>Historical snapshot, not live monitoring</span>
        </p>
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
        />
        <MetricCard
          label="Valid observations"
          value={formatInt(validObservations)}
          note="Records with a groundwater level"
          icon={Activity}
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
          compact
        />
        <MetricCard
          label="Observation period"
          value={period}
          note="First to last observation date"
          icon={CalendarRange}
          compact
        />
      </dl>
    </section>
  );
}

type ReadingGuideProps = {
  readonly unit: string;
  readonly period: string;
  readonly generatedAt: string;
};

function ReadingGuide({ unit, period, generatedAt }: ReadingGuideProps) {
  return (
    <Panel
      id="reading-guide"
      title="How to read these observations"
      description="What the values mean, and what this page does not show."
      icon={Info}
    >
      <ul className="flex flex-col gap-3 text-sm leading-relaxed text-foreground-secondary">
        <li>
          <span className="font-semibold text-foreground">Unit. </span>
          Groundwater depth is measured in {unit}, metres below ground level.
        </li>
        <li>
          <span className="font-semibold text-foreground">Direction. </span>
          A higher {unit} value means the water table is deeper below the
          surface. A lower value means it is closer to the surface.
        </li>
        <li>
          <span className="font-semibold text-foreground">
            Historical, not live.{" "}
          </span>
          Values are recorded observations from {period}, in a generated
          snapshot created {formatGeneratedAt(generatedAt)}. They are not
          real-time monitoring.
        </li>
        <li>
          <span className="font-semibold text-foreground">
            Irregular observations.{" "}
          </span>
          Stations are not necessarily observed on a fixed schedule. Points are
          plotted at their recorded dates and nothing is estimated between them.
        </li>
      </ul>
      <div className="mt-4 flex gap-3 rounded-lg border border-border bg-warning-soft p-3.5">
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
    <div className="flex flex-col gap-3">
      <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
        <table className="w-full min-w-[60rem] border-collapse text-left text-xs">
          <caption className="sr-only">
            Recorded groundwater observations by station, depth in {unit}
          </caption>
          <thead className="sticky top-0 bg-surface text-foreground-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Station
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Station ID
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Tehsil
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Block
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Observations
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                First observation
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Latest observation
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Latest depth ({unit})
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Recorded range ({unit})
              </th>
            </tr>
          </thead>
          <tbody className="text-foreground">
            {rows.map((row) => (
              <tr key={row.stationId} className="border-t border-border">
                <td className="px-3 py-2">{row.name}</td>
                <td className="px-3 py-2 text-foreground-muted">
                  {row.stationId}
                </td>
                <td className="px-3 py-2">{row.tehsil}</td>
                <td className="px-3 py-2">{row.block ?? NOT_RECORDED}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatInt(row.count)}
                </td>
                <td className="px-3 py-2">{formatIsoDate(row.firstDate)}</td>
                <td className="px-3 py-2">{formatIsoDate(row.latestDate)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {row.latestDepth.toFixed(2)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {row.minDepth === row.maxDepth
                    ? row.minDepth.toFixed(2)
                    : `${row.minDepth.toFixed(2)} \u2013 ${row.maxDepth.toFixed(2)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs leading-relaxed text-foreground-muted">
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
   Page
   -------------------------------------------------------------------------- */
export default async function GroundwaterPage() {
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
