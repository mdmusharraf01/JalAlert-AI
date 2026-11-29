// src/app/predictions/page.tsx
import type { ReactNode } from "react";
import {
  BookOpen,
  CalendarRange,
  CircleAlert,
  Database,
  MapPin,
  Scale,
  ShieldCheck,
  Sigma,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
  getStationBaselines,
} from "../../lib/data/groundwater";
import { StationBaselineTable } from "../../components/dashboard/station-baseline-table";
import type {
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

function formatLevel(value: number): string {
  return value.toFixed(2);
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

/** Signed difference at the same 2-decimal precision shown elsewhere on the page. */
function formatSignedDifference(value: number): string {
  const rounded = Number(value.toFixed(2));
  if (rounded === 0) return "0.00";
  return `${rounded > 0 ? "+" : "\u2212"}${Math.abs(rounded).toFixed(2)}`;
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
   Comparison data (derived only from existing snapshot fields)
   -------------------------------------------------------------------------- */
type DifferenceDirection = "deeper" | "shallower" | "same";

type ComparisonRow = {
  readonly station_id: string;
  readonly name: string | null;
  readonly latestDate: string | null;
  readonly observed: number;
  readonly baseline: number;
  /** observed minus baseline, in metres; descriptive only */
  readonly difference: number;
  readonly direction: DifferenceDirection;
};

type ComparisonData = {
  readonly rows: readonly ComparisonRow[];
  readonly okCount: number;
  /** status "ok" stations whose observed or baseline value is null */
  readonly omittedOkCount: number;
  readonly deeperCount: number;
  readonly shallowerCount: number;
  readonly sameCount: number;
  readonly scaleMax: number;
};

function classifyDifference(difference: number): DifferenceDirection {
  const rounded = Number(difference.toFixed(2));
  if (rounded > 0) return "deeper";
  if (rounded < 0) return "shallower";
  return "same";
}

function buildComparison(
  stations: readonly StationBaseline[],
  names: ReadonlyMap<string, string>,
): ComparisonData {
  const rows: ComparisonRow[] = [];
  let okCount = 0;

  for (const station of stations) {
    if (station.status !== "ok") continue;
    okCount += 1;

    const observed = station.latest_observed_level_m_bgl;
    const baseline = station.predicted_level_m_bgl;
    if (observed === null || baseline === null) continue; // never coerced to 0

    const difference = observed - baseline;
    rows.push({
      station_id: station.station_id,
      name: names.get(station.station_id) ?? null,
      latestDate: station.latest_observed_date,
      observed,
      baseline,
      difference,
      direction: classifyDifference(difference),
    });
  }

  rows.sort(
    (a, b) =>
      Math.abs(b.difference) - Math.abs(a.difference) ||
      (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") ||
      a.station_id.localeCompare(b.station_id),
  );

  let deeperCount = 0;
  let shallowerCount = 0;
  let sameCount = 0;
  let scaleMax = 0;
  for (const row of rows) {
    if (row.direction === "deeper") deeperCount += 1;
    else if (row.direction === "shallower") shallowerCount += 1;
    else sameCount += 1;
    scaleMax = Math.max(scaleMax, row.observed, row.baseline);
  }

  return {
    rows,
    okCount,
    omittedOkCount: okCount - rows.length,
    deeperCount,
    shallowerCount,
    sameCount,
    scaleMax,
  };
}

function barWidth(value: number, scaleMax: number): string {
  if (scaleMax <= 0) return "0%";
  const pct = Math.min(100, Math.max(0, (value / scaleMax) * 100));
  return `${pct}%`;
}

function directionText(direction: DifferenceDirection): string {
  switch (direction) {
    case "deeper":
      return "Latest observed is deeper than baseline";
    case "shallower":
      return "Latest observed is shallower than baseline";
    case "same":
      return "Same as baseline (to 0.01 m)";
  }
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

type CountTileProps = {
  readonly label: string;
  readonly value: number;
  readonly note: string;
  readonly dotClassName: string;
};

function CountTile({ label, value, note, dotClassName }: CountTileProps) {
  return (
    <div className="rounded-lg border border-border p-3">
      <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
        <span
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${dotClassName}`}
        />
        {label}
      </dt>
      <dd className="mt-1 text-lg font-semibold text-foreground tabular-nums">
        {formatInt(value)}
      </dd>
      <p className="text-xs text-foreground-muted">{note}</p>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page introduction and summary metrics
   -------------------------------------------------------------------------- */
type PageIntroProps = {
  readonly forecastMethod: string;
  readonly period: string;
};

function PageIntro({ forecastMethod, period }: PageIntroProps) {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Predictions
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
            This page shows{" "}
            <strong className="font-semibold text-foreground">
              historical baseline estimates
            </strong>{" "}
            for each monitoring station. They are calculated from past recorded
            readings and are not validated future forecasts.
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

      <div className="flex gap-3 rounded-lg border border-border bg-warning-soft p-3.5">
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warning"
        />
        <p className="text-sm leading-relaxed text-foreground-secondary">
          <span className="font-semibold text-foreground">
            Not a validated forecast.
          </span>{" "}
          Estimates use the method{" "}
          <span className="font-medium text-foreground">{forecastMethod}</span>.
          They are not machine-learning predictions, and they are not
          water-shortage or village-level predictions.
        </p>
      </div>
    </header>
  );
}

type SummaryMetricsProps = {
  readonly totalStations: number;
  readonly okStations: number;
  readonly insufficientStations: number;
  readonly minHistory: number;
};

function SummaryMetrics({
  totalStations,
  okStations,
  insufficientStations,
  minHistory,
}: SummaryMetricsProps) {
  return (
    <section aria-labelledby="summary-metrics-heading">
      <h3 id="summary-metrics-heading" className="sr-only">
        Baseline summary metrics
      </h3>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Monitoring stations"
          value={formatInt(totalStations)}
          note="Stations represented in dataset"
          icon={MapPin}
        />
        <MetricCard
          label="Baseline estimates available"
          value={formatInt(okStations)}
          note={`${sharePercent(okStations, totalStations).toFixed(
            1,
          )}% of stations (status ok)`}
          icon={ShieldCheck}
        />
        <MetricCard
          label="Insufficient history"
          value={formatInt(insufficientStations)}
          note={`${sharePercent(insufficientStations, totalStations).toFixed(
            1,
          )}% of stations; no estimate`}
          icon={CircleAlert}
        />
        <MetricCard
          label="Minimum history"
          value={`${formatInt(minHistory)} observations`}
          note="Valid readings a station needs for a baseline"
          icon={Sigma}
        />
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Comparison: latest observed level vs historical mean baseline
   -------------------------------------------------------------------------- */
type ComparisonPanelProps = {
  readonly data: ComparisonData;
  readonly unit: string;
  readonly insufficientStations: number;
};

function ComparisonPanel({
  data,
  unit,
  insufficientStations,
}: ComparisonPanelProps) {
  const {
    rows,
    omittedOkCount,
    deeperCount,
    shallowerCount,
    sameCount,
    scaleMax,
  } = data;

  return (
    <Panel
      id="comparison"
      title="Latest observed level vs historical mean baseline"
      description={`Two separate values per station, both in ${unit}: the most recent recorded reading, and the average of the station's available readings.`}
      icon={Scale}
    >
      <div className="flex flex-col gap-5">
        <p className="text-sm leading-relaxed text-foreground-secondary">
          The difference below is simply{" "}
          <span className="font-medium text-foreground">
            latest observed level minus historical mean baseline
          </span>
          . It shows where the latest recorded reading sits relative to the
          station&apos;s own historical mean. It is not a forecast error and not
          an accuracy metric, because the baseline is not a forecast of that
          reading.
        </p>

        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-sm text-foreground-muted">
            No station has both a latest observed level and a historical mean
            baseline estimate, so there is nothing to compare.
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <CountTile
                label="Latest observed deeper than baseline"
                value={deeperCount}
                note="stations (larger m bgl)"
                dotClassName="bg-accent"
              />
              <CountTile
                label="Latest observed shallower than baseline"
                value={shallowerCount}
                note="stations (smaller m bgl)"
                dotClassName="bg-foreground-muted"
              />
              <CountTile
                label="Same at 0.01 m precision"
                value={sameCount}
                note="stations"
                dotClassName="bg-warning"
              />
            </dl>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-foreground-secondary">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2 w-5 rounded-full bg-accent"
                />
                Latest observed level ({unit})
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2 w-5 rounded-full bg-foreground-muted"
                />
                Historical mean baseline estimate ({unit})
              </span>
            </div>

            <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
              <div className="hidden border-b border-border bg-surface-muted px-4 py-2 text-xs font-medium text-foreground-secondary sm:grid sm:grid-cols-[14rem_minmax(0,1fr)_10rem] sm:gap-4">
                <span>Station</span>
                <span>Observed vs baseline</span>
                <span className="text-right">Observed \u2212 baseline (m)</span>
              </div>

              <ul className="divide-y divide-border">
                {rows.map((row) => {
                  const observedText = formatLevel(row.observed);
                  const baselineText = formatLevel(row.baseline);
                  const label =
                    `Latest observed level ${observedText} ${unit}; ` +
                    `historical mean baseline ${baselineText} ${unit}.`;

                  return (
                    <li
                      key={row.station_id}
                      className="grid gap-3 px-4 py-3 sm:grid-cols-[14rem_minmax(0,1fr)_10rem] sm:items-center sm:gap-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {row.name ?? "Name not in readings"}
                        </p>
                        <p className="truncate text-xs text-foreground-muted">
                          {row.station_id}
                        </p>
                        <p className="text-xs text-foreground-muted">
                          Latest observation:{" "}
                          {row.latestDate
                            ? formatIsoDate(row.latestDate)
                            : NOT_AVAILABLE}
                        </p>
                      </div>

                      <div role="img" aria-label={label} className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full bg-accent"
                              style={{ width: barWidth(row.observed, scaleMax) }}
                            />
                          </div>
                          <span className="w-14 shrink-0 text-right text-xs text-foreground tabular-nums">
                            {observedText}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full bg-foreground-muted"
                              style={{ width: barWidth(row.baseline, scaleMax) }}
                            />
                          </div>
                          <span className="w-14 shrink-0 text-right text-xs text-foreground tabular-nums">
                            {baselineText}
                          </span>
                        </div>
                      </div>

                      <div className="sm:text-right">
                        <p className="text-sm font-semibold text-foreground tabular-nums">
                          {formatSignedDifference(row.difference)} m
                        </p>
                        <p className="text-xs text-foreground-muted">
                          {directionText(row.direction)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <p className="text-xs leading-relaxed text-foreground-muted">
              Stations are listed with the largest difference first. Bars for
              all stations share one scale starting at 0 {unit}. Larger values
              mean a deeper water table. Only stations with status ok and
              non-null values for both quantities are shown;{" "}
              {formatInt(insufficientStations)} stations with insufficient
              history are not compared.
              {omittedOkCount > 0
                ? ` ${formatInt(
                    omittedOkCount,
                  )} station(s) with status ok have a null latest observed level or baseline and are also left out.`
                : ""}
            </p>
          </>
        )}
      </div>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Station baseline overview (reuses StationBaselineTable)
   -------------------------------------------------------------------------- */
type BaselineOverviewPanelProps = {
  readonly stations: readonly StationBaseline[];
  readonly readings: readonly GroundwaterReading[];
  readonly unit: string;
  readonly forecastMethod: string;
  readonly disclaimer: string;
};

function BaselineOverviewPanel({
  stations,
  readings,
  unit,
  forecastMethod,
  disclaimer,
}: BaselineOverviewPanelProps) {
  return (
    <Panel
      id="station-baselines"
      title="Station baseline overview"
      description="All monitoring stations, with the latest recorded observation shown separately from the historical mean baseline estimate."
      icon={Database}
    >
      <StationBaselineTable
        stations={stations}
        readings={readings}
        unit={unit}
        forecastMethod={forecastMethod}
        disclaimer={disclaimer}
      />
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Explanatory section
   -------------------------------------------------------------------------- */
type ExplanationPanelProps = {
  readonly minHistory: number;
  readonly insufficientStations: number;
  readonly unit: string;
  readonly forecastMethod: string;
  readonly disclaimer: string;
};

function ExplanationPanel({
  minHistory,
  insufficientStations,
  unit,
  forecastMethod,
  disclaimer,
}: ExplanationPanelProps) {
  return (
    <Panel
      id="how-to-read"
      title="How to read these estimates"
      description="What the values mean, and what they cannot be used for."
      icon={BookOpen}
    >
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-5 text-sm leading-relaxed text-foreground-secondary md:grid-cols-2">
          <div>
            <h4 className="text-sm font-semibold text-foreground">
              What the historical mean baseline represents
            </h4>
            <p className="mt-1.5">
              For each station, the baseline is the historical mean (average) of
              that station&apos;s available recorded readings, in {unit}. It
              summarises where the station&apos;s recorded levels have typically
              been. It does not model trends, seasons or rainfall, and it says
              nothing about what future readings will be. Method identifier in
              the data:{" "}
              <span className="font-medium text-foreground">
                {forecastMethod}
              </span>
              .
            </p>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-foreground">
              Why some stations have insufficient history
            </h4>
            <p className="mt-1.5">
              A baseline is only produced when a station has at least{" "}
              {formatInt(minHistory)} valid observations.{" "}
              {formatInt(insufficientStations)} stations have fewer, so a
              single average over so few readings would not be a meaningful
              summary. Values that the snapshot does not provide are shown as
              &ldquo;{NOT_AVAILABLE}&rdquo;; they are never filled in or shown
              as zero.
            </p>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-foreground">
              What historical standard deviation means
            </h4>
            <p className="mt-1.5">
              The historical standard deviation, in metres, describes how widely
              a station&apos;s past readings have varied around their mean. A
              larger value means the recorded levels have varied more over
              time. It describes past variability only. It is not prediction
              confidence, not an uncertainty range around the baseline, and not
              a confidence interval.
            </p>
          </div>

          <div>
            <h4 className="text-sm font-semibold text-foreground">
              Why this is not a water-shortage alert
            </h4>
            <p className="mt-1.5">
              These are historical averages, not validated forecasts. A Random
              Forest model was also tested, and in chronological backtesting it
              did not outperform the historical baselines. The dataset also does
              not support village-level shortage prediction, and no shortage
              threshold is applied on this page. A latest observation that is
              deeper or shallower than a station&apos;s mean is not, by itself,
              a signal of shortage.
            </p>
          </div>
        </div>

        <div className="flex gap-3 rounded-lg border border-border bg-warning-soft p-3.5">
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <div className="text-sm text-foreground-secondary">
            <p>
              <span className="font-semibold text-foreground">
                Do not use this page for water-shortage alerts or planning
                decisions.
              </span>{" "}
              Treat the values as descriptive summaries of past readings only.
            </p>
            <p className="mt-2 text-xs">{disclaimer}</p>
          </div>
        </div>
      </div>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default async function PredictionsPage() {
  const [readingsPayload, baselinesPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getStationBaselines(),
    getGroundwaterSummary(),
  ]);

  const readingsMeta = readingsPayload.metadata;
  const baselineMeta = baselinesPayload.metadata;

  assertConsistentMetadata(readingsMeta, baselineMeta);

  const unit = baselineMeta.groundwater_level_unit;
  const counts = summary.baseline_status_counts;
  const period = formatPeriod(summary.date_range);

  // Display names by exact station_id (first occurrence), as the table does.
  const names = new Map<string, string>();
  for (const reading of readingsPayload.readings) {
    if (!names.has(reading.station_id)) {
      names.set(reading.station_id, reading.Station);
    }
  }

  const comparison = buildComparison(baselinesPayload.stations, names);

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageIntro forecastMethod={baselineMeta.forecast_method} period={period} />

      <SummaryMetrics
        totalStations={summary.unique_stations}
        okStations={counts.ok}
        insufficientStations={counts.insufficient_history}
        minHistory={baselineMeta.min_history}
      />

      <BaselineOverviewPanel
        stations={baselinesPayload.stations}
        readings={readingsPayload.readings}
        unit={unit}
        forecastMethod={baselineMeta.forecast_method}
        disclaimer={baselineMeta.disclaimer}
      />

      <ComparisonPanel
        data={comparison}
        unit={unit}
        insufficientStations={counts.insufficient_history}
      />

      <ExplanationPanel
        minHistory={baselineMeta.min_history}
        insufficientStations={counts.insufficient_history}
        unit={unit}
        forecastMethod={baselineMeta.forecast_method}
        disclaimer={baselineMeta.disclaimer}
      />
    </div>
  );
}