
import type { ReactNode } from "react";
import {
  Activity,
  CalendarRange,
  CircleAlert,
  Database,
  LineChart,
  MapPin,
  ShieldCheck,
  Sigma,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
  getStationBaselines,
} from "../lib/data/groundwater";
import { GroundwaterSeriesChart } from "../components/dashboard/groundwater-series-chart";
import type { ChartReading } from "../components/dashboard/groundwater-series-chart";
import { StationBaselineTable } from "../components/dashboard/station-baseline-table";
import type {
  GroundwaterMetadata,
  GroundwaterReading,
  GroundwaterSummary,
  StationBaseline,
} from "../lib/types/groundwater";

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

function formatGeneratedAt(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function sharePercent(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

/* ---------------------------------------------------------------------------
   Snapshot consistency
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
   Building blocks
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
   Page introduction and metrics
   -------------------------------------------------------------------------- */
type PageIntroProps = {
  readonly district: string;
  readonly state: string;
  readonly unit: string;
  readonly period: string;
};

function PageIntro({ district, state, unit, period }: PageIntroProps) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Groundwater Overview
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
          Monitors recorded groundwater levels at stations across {district}{" "}
          district, {state}, measured as depth below ground level and reported
          in {unit}. Larger values mean a deeper water table.
        </p>
      </div>

      <p className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground-secondary">
        <CalendarRange
          aria-hidden="true"
          className="size-3.5 text-accent"
        />
        <span>Data period: {period}</span>
      </p>
    </header>
  );
}

type KeyMetricsProps = {
  readonly stations: number;
  readonly totalRecords: number;
  readonly validObservations: number;
  readonly period: string;
};

function KeyMetrics({
  stations,
  totalRecords,
  validObservations,
  period,
}: KeyMetricsProps) {
  return (
    <section aria-labelledby="key-metrics-heading">
      <h3 id="key-metrics-heading" className="sr-only">
        Key metrics
      </h3>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Monitoring stations"
          value={formatInt(stations)}
          note="Stations represented in dataset"
          icon={MapPin}
        />
        <MetricCard
          label="Total records"
          value={formatInt(totalRecords)}
          note="Rows in the cleaned dataset"
          icon={Database}
        />
        <MetricCard
          label="Valid observations"
          value={formatInt(validObservations)}
          note="Records with a groundwater level"
          icon={Activity}
        />
        <MetricCard
          label="Observation coverage"
          value={period}
          note="First to last observation date"
          icon={CalendarRange}
          compact
        />
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Groundwater chart
   -------------------------------------------------------------------------- */
type GroundwaterSeriesPanelProps = {
  readonly readings: readonly ChartReading[];
  readonly unit: string;
};

function GroundwaterSeriesPanel({
  readings,
  unit,
}: GroundwaterSeriesPanelProps) {
  return (
    <Panel
      id="series"
      title="Groundwater levels over time"
      description={`Recorded historical observations by station, depth in ${unit}. Larger values mean a deeper water table.`}
      icon={LineChart}
    >
      <GroundwaterSeriesChart readings={readings} unit={unit} />
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Methodology
   -------------------------------------------------------------------------- */
type MethodologyCardProps = {
  readonly forecastMethod: string;
  readonly minHistory: number;
  readonly disclaimer: string;
  readonly generatedAt: string;
};

function MethodologyCard({
  forecastMethod,
  minHistory,
  disclaimer,
  generatedAt,
}: MethodologyCardProps) {
  return (
    <Panel
      id="methodology"
      title="Estimate methodology"
      description="How station estimates are produced, and what they are not."
      icon={Sigma}
    >
      <div className="flex flex-col gap-4 text-sm leading-relaxed text-foreground-secondary">
        <p>
          Station estimates use the{" "}
          <strong className="font-semibold text-foreground">
            historical mean
          </strong>{" "}
          of each station&apos;s earlier recorded readings. By default, a
          station needs at least {formatInt(minHistory)} valid historical
          readings to receive an estimate.
        </p>

        <p>
          A Random Forest model was also tested. In chronological backtesting
          it did not outperform the historical baselines, so it is not used.
        </p>

        <p className="text-xs text-foreground-muted">
          Method identifier in the data:{" "}
          <span className="font-medium text-foreground">{forecastMethod}</span>
          . Baseline snapshot generated {formatGeneratedAt(generatedAt)}.
        </p>

        <div className="flex gap-3 rounded-lg border border-border bg-warning-soft p-3.5">
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <div className="text-foreground-secondary">
            <p>
              <span className="font-semibold text-foreground">
                A baseline estimate is not a validated forecast.
              </span>{" "}
              It is not a water-shortage or village-level prediction, and it
              implies no target survey date. Treat values as indicative only.
            </p>
            <p className="mt-2 text-xs">{disclaimer}</p>
          </div>
        </div>
      </div>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Data coverage
   -------------------------------------------------------------------------- */
type CoverageCardProps = {
  readonly totalRecords: number;
  readonly validObservations: number;
  readonly unavailableObservations: number;
  readonly stations: number;
};

function CoverageCard({
  totalRecords,
  validObservations,
  unavailableObservations,
  stations,
}: CoverageCardProps) {
  const validSharePercent = sharePercent(validObservations, totalRecords);
  const unavailableSharePercent = sharePercent(
    unavailableObservations,
    totalRecords,
  );

  const validWidth = `${validSharePercent}%`;
  const unavailableWidth = `${unavailableSharePercent}%`;

  const summary = `${formatInt(validObservations)} of ${formatInt(
    totalRecords,
  )} records have a valid groundwater-level value. ${formatInt(
    unavailableObservations,
  )} records do not.`;

  return (
    <Panel
      id="coverage"
      title="Data coverage"
      description="Total records compared with valid groundwater observations."
      icon={ShieldCheck}
    >
      <div className="flex flex-col gap-5">
        <div>
          <div
            role="img"
            aria-label={summary}
            className="flex h-3 w-full overflow-hidden rounded-full bg-surface-muted"
          >
            <div className="h-full bg-accent" style={{ width: validWidth }} />
            <div
              className="h-full bg-warning"
              style={{ width: unavailableWidth }}
            />
          </div>

          <p className="mt-2 text-xs text-foreground-muted">
            Bar shows the true proportions of {formatInt(totalRecords)}{" "}
            records.
          </p>
        </div>

        <p className="text-sm leading-relaxed text-foreground-secondary">
  {formatInt(unavailableObservations)} of {formatInt(totalRecords)}{" "}
  records have no valid groundwater-level value. These records are
  counted in the dataset summary but are not included in the readings
  snapshot this dashboard displays.
</p>

        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
          <div className="rounded-lg border border-border p-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-accent"
              />
              Valid observations
            </dt>
            <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">
              {formatInt(validObservations)}
            </dd>
            <p className="text-xs text-foreground-muted">
              {validSharePercent.toFixed(1)}% of records
            </p>
          </div>

          <div className="rounded-lg border border-border p-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-warning"
              />
              Unavailable groundwater levels
            </dt>
            <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">
              {formatInt(unavailableObservations)}
            </dd>
            <p className="text-xs text-foreground-muted">
              {unavailableSharePercent.toFixed(1)}% of records
            </p>
          </div>

          <div className="rounded-lg border border-border p-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-foreground-muted"
              />
              Total records
            </dt>
            <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">
              {formatInt(totalRecords)}
            </dd>
            <p className="text-xs text-foreground-muted">All rows</p>
          </div>
        </dl>

        <p className="text-xs leading-relaxed text-foreground-muted">
  Counts come from the dataset summary: {formatInt(totalRecords)} records
  from {formatInt(stations)} stations, of which{" "}
  {formatInt(validObservations)} have a valid groundwater-level value.
</p>
      </div>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Station baseline estimates
   -------------------------------------------------------------------------- */
type BaselinePanelProps = {
  readonly stations: readonly StationBaseline[];
  readonly readings: readonly GroundwaterReading[];
  readonly counts: GroundwaterSummary["baseline_status_counts"];
  readonly unit: string;
  readonly forecastMethod: string;
  readonly minHistory: number;
  readonly disclaimer: string;
};

function BaselinePanel({
  stations,
  readings,
  counts,
  unit,
  forecastMethod,
  minHistory,
  disclaimer,
}: BaselinePanelProps) {
  return (
    <Panel
      id="baselines"
      title="Station baseline estimates"
      description="Historical-mean baseline estimates per station, kept separate from recorded observations. These are not validated forecasts."
      icon={MapPin}
    >
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-border p-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-accent"
              />
              Baseline estimate available
            </dt>
            <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">
              {formatInt(counts.ok)}
            </dd>
            <p className="text-xs text-foreground-muted">stations</p>
          </div>

          <div className="rounded-lg border border-border p-3">
            <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-warning"
              />
              Insufficient history
            </dt>
            <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">
              {formatInt(counts.insufficient_history)}
            </dd>
            <p className="text-xs text-foreground-muted">
              stations with fewer than {formatInt(minHistory)} valid readings
              have no estimate
            </p>
          </div>
        </dl>

        <StationBaselineTable
          stations={stations}
          readings={readings}
          unit={unit}
          forecastMethod={forecastMethod}
          disclaimer={disclaimer}
        />
      </div>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default async function OverviewPage() {
  const [readingsPayload, baselinesPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getStationBaselines(),
    getGroundwaterSummary(),
  ]);

  const readingsMeta = readingsPayload.metadata;
  const baselineMeta = baselinesPayload.metadata;

  assertConsistentMetadata(readingsMeta, baselineMeta);

  const period = formatPeriod(summary.date_range);

  const chartReadings: ChartReading[] = readingsPayload.readings.map(
    ({ station_id, Station, record_date, groundwater_level_m_bgl }) => ({
      station_id,
      Station,
      record_date,
      groundwater_level_m_bgl,
    }),
  );

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageIntro
        district={readingsMeta.district}
        state={readingsMeta.state}
        unit={readingsMeta.groundwater_level_unit}
        period={period}
      />

      <KeyMetrics
        stations={summary.unique_stations}
        totalRecords={summary.total_records}
        validObservations={summary.valid_observations}
        period={period}
      />

      <GroundwaterSeriesPanel
        readings={chartReadings}
        unit={readingsMeta.groundwater_level_unit}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
        <MethodologyCard
          forecastMethod={baselineMeta.forecast_method}
          minHistory={baselineMeta.min_history}
          disclaimer={baselineMeta.disclaimer}
          generatedAt={baselineMeta.generated_at}
        />

        <CoverageCard
          totalRecords={summary.total_records}
          validObservations={summary.valid_observations}
          unavailableObservations={summary.unavailable_observations}
          stations={summary.unique_stations}
        />
      </div>

      <BaselinePanel
        stations={baselinesPayload.stations}
        readings={readingsPayload.readings}
        counts={summary.baseline_status_counts}
        unit={readingsMeta.groundwater_level_unit}
        forecastMethod={baselineMeta.forecast_method}
        minHistory={baselineMeta.min_history}
        disclaimer={baselineMeta.disclaimer}
      />
    </div>
  );
}
