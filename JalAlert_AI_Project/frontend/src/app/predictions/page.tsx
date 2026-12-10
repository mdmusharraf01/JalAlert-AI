// src/app/predictions/page.tsx
import { Suspense } from "react";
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

type CountTileProps = {
  readonly label: string;
  readonly value: number;
  readonly note: string;
  readonly dotClassName: string;
};

function CountTile({ label, value, note, dotClassName }: CountTileProps) {
  return (
    <div className="rounded-lg border border-border bg-surface-muted p-4">
      <dt className="flex items-center gap-2 text-xs font-medium text-foreground-secondary">
        <span
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${dotClassName}`}
        />
        {label}
      </dt>
      <dd className="mt-1.5 text-2xl font-semibold text-foreground tabular-nums">
        {formatInt(value)}
      </dd>
      <dd className="text-xs text-foreground-muted">{note}</dd>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Hero and summary metrics
   -------------------------------------------------------------------------- */
type PageIntroProps = {
  readonly forecastMethod: string;
  readonly period: string;
  readonly unit: string;
  readonly minHistory: number;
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

function PageIntro({
  forecastMethod,
  period,
  unit,
  minHistory,
}: PageIntroProps) {
  return (
    <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
      <div aria-hidden="true" className="h-1 bg-accent" />

      <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
        <div className="flex min-w-0 flex-col justify-center">
          <p className="inline-flex w-fit items-center gap-2 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground">
            <Sigma aria-hidden="true" className="size-3.5" />
            <span>Historical baseline estimates</span>
          </p>

          <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
            Predictions
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            This page shows{" "}
            <strong className="font-semibold text-accent-foreground">
              historical baseline estimates
            </strong>{" "}
            for each monitoring station. They are calculated from past recorded
            readings and are not validated future forecasts.
          </p>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75">
            <span className="font-semibold text-accent-foreground">
              Not a validated forecast.
            </span>{" "}
            Estimates use the method{" "}
            <span className="font-medium text-accent-foreground">
              {forecastMethod}
            </span>
            . They are not machine-learning predictions, and they are not
            water-shortage or village-level predictions.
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
              icon={Scale}
              label="Depth unit"
              value={`${unit} (larger value = deeper water table)`}
            />
            <ContextRow
              icon={Database}
              label="Minimum history per station"
              value={`${formatInt(minHistory)} valid observations`}
            />
          </dl>

          <p className="mt-1 border-t border-accent-foreground/15 pt-3.5 text-xs leading-relaxed text-accent-foreground/70">
            A baseline is the historical mean of a station&apos;s past recorded
            readings. It summarises the past and says nothing about future
            readings.
          </p>
        </div>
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
          tone="accent"
        />
        <MetricCard
          label="Baseline estimates available"
          value={formatInt(okStations)}
          note={`${sharePercent(okStations, totalStations).toFixed(
            1,
          )}% of stations (status ok)`}
          icon={ShieldCheck}
          tone="success"
        />
        <MetricCard
          label="Insufficient history"
          value={formatInt(insufficientStations)}
          note={`${sharePercent(insufficientStations, totalStations).toFixed(
            1,
          )}% of stations; no estimate`}
          icon={CircleAlert}
          tone="warning"
        />
        <MetricCard
          label="Minimum history"
          value={`${formatInt(minHistory)} observations`}
          note="Valid readings a station needs for a baseline"
          icon={Sigma}
          tone="neutral"
          compact
        />
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Comparison: latest observed level vs historical mean baseline
   -------------------------------------------------------------------------- */
const COMPARISON_GRID =
  "sm:grid sm:grid-cols-[13rem_minmax(0,1fr)_11rem] sm:items-center sm:gap-5";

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
        <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm leading-relaxed text-foreground-secondary">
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
          <p className="rounded-lg border border-dashed border-border-strong bg-surface-muted px-6 py-8 text-center text-sm text-foreground-secondary">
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

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-border bg-surface-muted px-4 py-2.5 text-xs text-foreground-secondary">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-5 rounded-full bg-accent"
                />
                Latest observed level ({unit})
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-5 rounded-full bg-foreground-muted"
                />
                Historical mean baseline estimate ({unit})
              </span>
            </div>

            <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
              <div
                className={[
                  "sticky top-0 z-10 hidden border-b border-border-strong bg-surface-muted px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary",
                  COMPARISON_GRID,
                ].join(" ")}
              >
                <span>Station</span>
                <span>Observed vs baseline</span>
                <span className="text-right">Observed {"\u2212"} baseline (m)</span>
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
                      className={["grid gap-3 px-4 py-4", COMPARISON_GRID].join(
                        " ",
                      )}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {row.name ?? "Name not in readings"}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-muted">
                          <span className="rounded bg-surface-muted px-1.5 py-0.5 font-medium tabular-nums text-foreground-secondary">
                            {row.station_id}
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-foreground-muted">
                          Latest observation:{" "}
                          {row.latestDate
                            ? formatIsoDate(row.latestDate)
                            : NOT_AVAILABLE}
                        </p>
                      </div>

                      <div role="img" aria-label={label} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full bg-accent"
                              style={{ width: barWidth(row.observed, scaleMax) }}
                            />
                          </div>
                          <span className="w-14 shrink-0 text-right text-xs font-semibold text-foreground tabular-nums">
                            {observedText}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full bg-foreground-muted"
                              style={{ width: barWidth(row.baseline, scaleMax) }}
                            />
                          </div>
                          <span className="w-14 shrink-0 text-right text-xs text-foreground-secondary tabular-nums">
                            {baselineText}
                          </span>
                        </div>
                      </div>

                      <div className="sm:text-right">
                        <p className="text-base font-semibold text-foreground tabular-nums">
                          {formatSignedDifference(row.difference)} m
                        </p>
                        <p className="mt-0.5 text-xs leading-snug text-foreground-muted">
                          {directionText(row.direction)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-xs leading-relaxed text-foreground-muted">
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
      prominent
    >
      <div className="min-w-0">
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
   Explanatory section
   -------------------------------------------------------------------------- */
type ExplanationPanelProps = {
  readonly minHistory: number;
  readonly insufficientStations: number;
  readonly unit: string;
  readonly forecastMethod: string;
  readonly disclaimer: string;
};

function ExplanationItem({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface-muted p-4">
      <h4 className="text-sm font-semibold text-foreground">{title}</h4>
      <p className="mt-1.5">{children}</p>
    </div>
  );
}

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
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 text-sm leading-relaxed text-foreground-secondary md:grid-cols-2">
          <ExplanationItem title="What the historical mean baseline represents">
            For each station, the baseline is the historical mean (average) of
            that station&apos;s available recorded readings, in {unit}. It
            summarises where the station&apos;s recorded levels have typically
            been. It does not model trends, seasons or rainfall, and it says
            nothing about what future readings will be. Method identifier in the
            data:{" "}
            <span className="font-medium text-foreground">
              {forecastMethod}
            </span>
            .
          </ExplanationItem>

          <ExplanationItem title="Why some stations have insufficient history">
            A baseline is only produced when a station has at least{" "}
            {formatInt(minHistory)} valid observations.{" "}
            {formatInt(insufficientStations)} stations have fewer, so a single
            average over so few readings would not be a meaningful summary.
            Values that the snapshot does not provide are shown as
            &ldquo;{NOT_AVAILABLE}&rdquo;; they are never filled in or shown as
            zero.
          </ExplanationItem>

          <ExplanationItem title="What historical standard deviation means">
            The historical standard deviation, in metres, describes how widely a
            station&apos;s past readings have varied around their mean. A larger
            value means the recorded levels have varied more over time. It
            describes past variability only. It is not prediction confidence,
            not an uncertainty range around the baseline, and not a confidence
            interval.
          </ExplanationItem>

          <ExplanationItem title="Why this is not a water-shortage alert">
            These are historical averages, not validated forecasts. A Random
            Forest model was also tested, and in chronological backtesting it
            did not outperform the historical baselines. The dataset also does
            not support village-level shortage prediction, and no shortage
            threshold is applied on this page. A latest observation that is
            deeper or shallower than a station&apos;s mean is not, by itself, a
            signal of shortage.
          </ExplanationItem>
        </div>

        <div className="flex gap-3 rounded-lg border border-warning/30 bg-warning-soft p-4">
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
   Loading fallback (static: renders instantly and never fetches data)
   -------------------------------------------------------------------------- */
const METRIC_PLACEHOLDERS = [0, 1, 2, 3] as const;
const CONTEXT_ROW_PLACEHOLDERS = [0, 1, 2] as const;
const TABLE_ROW_PLACEHOLDERS = [0, 1, 2, 3, 4, 5] as const;
const COMPARISON_ROW_PLACEHOLDERS = [0, 1, 2, 3] as const;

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

function PredictionsFallback() {
  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <p role="status" className="sr-only">
        Loading predictions
      </p>

      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-48 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Predictions
            </h2>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
              This page shows{" "}
              <strong className="font-semibold text-accent-foreground">
                historical baseline estimates
              </strong>{" "}
              for each monitoring station. They are calculated from past
              recorded readings and are not validated future forecasts.
            </p>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75">
              <span className="font-semibold text-accent-foreground">
                Not a validated forecast.
              </span>{" "}
              These are historical baseline estimates. They are not
              machine-learning predictions, and they are not water-shortage or
              village-level predictions.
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
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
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
        id="station-baselines-loading"
        title="Station baseline overview"
        description="All monitoring stations, with the latest recorded observation shown separately from the historical mean baseline estimate."
        icon={Database}
        prominent
      >
        <div aria-hidden="true" className="flex flex-col gap-2">
          <SkeletonBar className="h-10 w-full rounded-lg" />
          {TABLE_ROW_PLACEHOLDERS.map((index) => (
            <SkeletonBar key={index} className="h-9 w-full" />
          ))}
        </div>
      </Panel>

      <Panel
        id="comparison-loading"
        title="Latest observed level vs historical mean baseline"
        description="Two separate values per station: the most recent recorded reading, and the average of the station's available readings."
        icon={Scale}
      >
        <div aria-hidden="true" className="flex flex-col gap-4">
          <SkeletonBar className="h-16 w-full rounded-lg" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SkeletonBar className="h-24 w-full rounded-lg" />
            <SkeletonBar className="h-24 w-full rounded-lg" />
            <SkeletonBar className="h-24 w-full rounded-lg" />
          </div>
          <SkeletonBar className="h-10 w-full rounded-lg" />
          <div className="flex flex-col gap-2">
            {COMPARISON_ROW_PLACEHOLDERS.map((index) => (
              <SkeletonBar key={index} className="h-16 w-full rounded-lg" />
            ))}
          </div>
        </div>
      </Panel>

      <Panel
        id="how-to-read-loading"
        title="How to read these estimates"
        description="What the values mean, and what they cannot be used for."
        icon={BookOpen}
      >
        <div
          aria-hidden="true"
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          {METRIC_PLACEHOLDERS.map((index) => (
            <SkeletonBar key={index} className="h-36 w-full rounded-lg" />
          ))}
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Request-time content
   -------------------------------------------------------------------------- */
async function PredictionsContent() {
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
      <PageIntro
        forecastMethod={baselineMeta.forecast_method}
        period={period}
        unit={unit}
        minHistory={baselineMeta.min_history}
      />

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

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function PredictionsPage() {
  return (
    <Suspense fallback={<PredictionsFallback />}>
      <PredictionsContent />
    </Suspense>
  );
}