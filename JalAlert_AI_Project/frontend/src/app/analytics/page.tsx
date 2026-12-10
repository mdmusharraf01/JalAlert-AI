import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  CalendarRange,
  CircleAlert,
  Database,
  MapPin,
  Ruler,
  ShieldCheck,
  Sigma,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
  getStationBaselines,
} from "../../lib/data/groundwater";
import type {
  GroundwaterMetadata,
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

function formatGeneratedAt(value: string | null): string {
  if (value === null) return "Not provided by API";

  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;

  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}

/** Percentage of `total`; 0 when there are no records (avoids NaN / Infinity). */
function sharePercent(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

/* ---------------------------------------------------------------------------
   Snapshot consistency: the two exports must describe the same snapshot.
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
   Derived data. Everything below is grouping, counting, min, max or a plain
   mean of recorded readings. Nothing is estimated, smoothed or interpolated.
   -------------------------------------------------------------------------- */
type MonthBucket = {
  readonly key: string; // "YYYY-MM"
  readonly year: number;
  readonly month: number; // 1-12
  readonly count: number;
};

/**
 * Calendar-month counts of valid observations from the first to the last
 * month that has one. Months in between with no observation are real zeros.
 * record_date is validated as YYYY-MM-DD by the data layer, so slicing is safe.
 */
function buildMonthly(readings: readonly GroundwaterReading[]): MonthBucket[] {
  if (readings.length === 0) return [];

  const counts = new Map<string, number>();
  let minKey = readings[0].record_date.slice(0, 7);
  let maxKey = minKey;
  for (const r of readings) {
    const key = r.record_date.slice(0, 7);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (key < minKey) minKey = key;
    if (key > maxKey) maxKey = key;
  }

  let year = Number(minKey.slice(0, 4));
  let month = Number(minKey.slice(5, 7));
  const endYear = Number(maxKey.slice(0, 4));
  const endMonth = Number(maxKey.slice(5, 7));

  const buckets: MonthBucket[] = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    buckets.push({ key, year, month, count: counts.get(key) ?? 0 });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return buckets;
}

type YearBucket = {
  readonly year: number;
  readonly count: number;
  readonly stations: number;
};

function buildYearly(readings: readonly GroundwaterReading[]): YearBucket[] {
  if (readings.length === 0) return [];

  const acc = new Map<number, { count: number; stations: Set<string> }>();
  let minYear = Number(readings[0].record_date.slice(0, 4));
  let maxYear = minYear;
  for (const r of readings) {
    const year = Number(r.record_date.slice(0, 4));
    const entry = acc.get(year) ?? { count: 0, stations: new Set<string>() };
    entry.count += 1;
    entry.stations.add(r.station_id);
    acc.set(year, entry);
    if (year < minYear) minYear = year;
    if (year > maxYear) maxYear = year;
  }

  const buckets: YearBucket[] = [];
  for (let year = minYear; year <= maxYear; year += 1) {
    const entry = acc.get(year);
    buckets.push({
      year,
      count: entry?.count ?? 0,
      stations: entry?.stations.size ?? 0,
    });
  }
  return buckets;
}

type StationStat = {
  readonly stationId: string;
  readonly name: string;
  readonly count: number;
  /** Descriptive historical average: the mean of this station's recorded readings. */
  readonly mean: number;
  readonly min: number;
  readonly max: number;
};

function buildStationStats(
  readings: readonly GroundwaterReading[],
): StationStat[] {
  const acc = new Map<
    string,
    {
      name: string;
      latestDate: string;
      count: number;
      sum: number;
      min: number;
      max: number;
    }
  >();

  for (const r of readings) {
    const depth = r.groundwater_level_m_bgl;
    const entry = acc.get(r.station_id);
    if (!entry) {
      acc.set(r.station_id, {
        name: r.Station,
        latestDate: r.record_date,
        count: 1,
        sum: depth,
        min: depth,
        max: depth,
      });
      continue;
    }
    entry.count += 1;
    entry.sum += depth;
    entry.min = Math.min(entry.min, depth);
    entry.max = Math.max(entry.max, depth);
    if (r.record_date >= entry.latestDate) {
      entry.latestDate = r.record_date;
      entry.name = r.Station;
    }
  }

  return [...acc.entries()].map(([stationId, e]) => ({
    stationId,
    name: e.name,
    count: e.count,
    mean: e.sum / e.count,
    min: e.min,
    max: e.max,
  }));
}

/** Number of stations for each observation count, including real zeros in gaps. */
function buildObservationHistogram(
  stats: readonly StationStat[],
): { observations: number; stations: number }[] {
  if (stats.length === 0) return [];
  const byCount = new Map<number, number>();
  let min = stats[0].count;
  let max = min;
  for (const s of stats) {
    byCount.set(s.count, (byCount.get(s.count) ?? 0) + 1);
    if (s.count < min) min = s.count;
    if (s.count > max) max = s.count;
  }
  const result: { observations: number; stations: number }[] = [];
  for (let n = min; n <= max; n += 1) {
    result.push({ observations: n, stations: byCount.get(n) ?? 0 });
  }
  return result;
}

/** Axis ticks at "nice" integer-or-decimal steps with at most five intervals. */
function niceScale(
  max: number,
  minExponent: number,
): { ticks: number[]; top: number; decimals: number } {
  if (!(max > 0)) return { ticks: [0, 1], top: 1, decimals: 0 };
  for (let e = minExponent; e < 12; e += 1) {
    for (const base of [1, 2, 5]) {
      const step = base * 10 ** e;
      const intervals = Math.ceil(max / step - 1e-9);
      if (intervals <= 5) {
        return {
          ticks: Array.from({ length: intervals + 1 }, (_, i) => i * step),
          top: intervals * step,
          decimals: e < 0 ? -e : 0,
        };
      }
    }
  }
  return { ticks: [0, max], top: max, decimals: 0 };
}

/* ---------------------------------------------------------------------------
   Building blocks (same token classes as the redesigned Dashboard)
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
            compact ? "text-2xl leading-8" : "text-3xl",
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

function EmptyState({ children }: { readonly children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border-strong bg-surface-muted px-6 py-8 text-center text-sm text-foreground-secondary">
      {children}
    </p>
  );
}

/* ---------------------------------------------------------------------------
   Column chart: server-rendered, proportional bars with a zero baseline.
   Hover tooltips use the native title attribute; the same data is also
   available to assistive technology through a visually hidden table.
   Dense charts get a minimum width and scroll horizontally on narrow screens.
   -------------------------------------------------------------------------- */
type ColumnItem = {
  readonly label: string;
  readonly value: number;
  readonly tooltip: string;
  readonly showLabel: boolean;
};

type ColumnChartProps = {
  readonly items: readonly ColumnItem[];
  readonly ariaLabel: string;
  readonly yTitle: string;
  readonly xTitle: string;
  readonly labelHeader: string;
  readonly valueHeader: string;
  readonly srTable?: boolean;
  /** Tailwind height classes for the plot area. */
  readonly heightClass?: string;
};

function ColumnChart({
  items,
  ariaLabel,
  yTitle,
  xTitle,
  labelHeader,
  valueHeader,
  srTable = true,
  heightClass = "h-56",
}: ColumnChartProps) {
  const max = Math.max(0, ...items.map((item) => item.value));
  const { ticks, top, decimals } = niceScale(max, 0);
  const showValues = items.length <= 12;
  const minWidthRem =
    items.length > 12
      ? Math.min(Math.max(items.length * 0.75 + 3, 24), 80)
      : undefined;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium text-foreground-secondary">{yTitle}</p>

      <div className="overflow-x-auto pb-1">
        <div
          role="img"
          aria-label={ariaLabel}
          className="mt-2"
          style={
            minWidthRem !== undefined
              ? { minWidth: `${minWidthRem}rem` }
              : undefined
          }
        >
          <div className="flex">
            <div className={["relative w-9 shrink-0", heightClass].join(" ")}>
              {ticks.map((tick) => (
                <span
                  key={tick}
                  className="absolute right-1.5 translate-y-1/2 text-[10px] tabular-nums text-foreground-muted"
                  style={{ bottom: `${(tick / top) * 100}%` }}
                >
                  {tick.toFixed(decimals)}
                </span>
              ))}
            </div>

            <div
              className={[
                "relative flex-1 border-b border-l border-border-strong",
                heightClass,
              ].join(" ")}
            >
              {ticks
                .filter((tick) => tick > 0)
                .map((tick) => (
                  <div
                    key={tick}
                    className="absolute inset-x-0 border-t border-border"
                    style={{ bottom: `${(tick / top) * 100}%` }}
                  />
                ))}
              <div className="absolute inset-0 flex items-end gap-0.5">
                {items.map((item, index) => {
                  const height = (item.value / top) * 100;
                  return (
                    <div
                      key={`${item.label}-${index}`}
                      title={item.tooltip}
                      className="group relative h-full min-w-0 flex-1"
                    >
                      <div
                        className="absolute bottom-0 left-1/2 w-full max-w-14 -translate-x-1/2 rounded-t-sm bg-accent group-hover:opacity-80"
                        style={{ height: `${height}%` }}
                      />
                      {showValues ? (
                        <span
                          className="absolute left-1/2 -translate-x-1/2 text-[10px] font-medium tabular-nums text-foreground-secondary"
                          style={{ bottom: `calc(${height}% + 2px)` }}
                        >
                          {formatInt(item.value)}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex pl-9">
            <div className="flex flex-1 gap-0.5 border-l border-transparent">
              {items.map((item, index) => (
                <div
                  key={`${item.label}-${index}`}
                  className="relative h-5 min-w-0 flex-1"
                >
                  {item.showLabel ? (
                    <span className="absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap text-[10px] tabular-nums text-foreground-muted">
                      {item.label}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <p className="text-center text-xs font-medium text-foreground-secondary">
        {xTitle}
      </p>

      {srTable ? (
        <table className="sr-only">
          <caption>{ariaLabel}</caption>
          <thead>
            <tr>
              <th scope="col">{labelHeader}</th>
              <th scope="col">{valueHeader}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={`${item.label}-${index}`}>
                <th scope="row">{item.tooltip.split(":")[0]}</th>
                <td>{item.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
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

function AnalyticsIntro({ district, state, unit, period }: IntroProps) {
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
            Analytics
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            This page analyzes recorded groundwater observations across{" "}
            {district} district, {state}: how they are distributed over time
            and across stations. Observation counts describe data coverage;
            groundwater depth is reported separately in {unit}, where larger
            values mean a deeper water table.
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

type CoverageMetricsProps = {
  readonly totalRecords: number;
  readonly validObservations: number;
  readonly unavailableObservations: number;
  readonly stationsTotal: number;
  readonly stationsWithReadings: number;
};

function CoverageMetrics({
  totalRecords,
  validObservations,
  unavailableObservations,
  stationsTotal,
  stationsWithReadings,
}: CoverageMetricsProps) {
  return (
    <section aria-labelledby="coverage-metrics-heading">
      <h3 id="coverage-metrics-heading" className="sr-only">
        Data coverage metrics
      </h3>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Total records"
          value={formatInt(totalRecords)}
          note="Rows in the dataset"
          icon={Database}
          tone="neutral"
        />
        <MetricCard
          label="Valid observations"
          value={formatInt(validObservations)}
          note={`${sharePercent(validObservations, totalRecords).toFixed(
            1,
          )}% of records have a groundwater level`}
          icon={Activity}
          tone="success"
        />
        <MetricCard
          label="Unavailable observations"
          value={formatInt(unavailableObservations)}
          note={`${sharePercent(unavailableObservations, totalRecords).toFixed(
            1,
          )}% of records have no groundwater level`}
          icon={CircleAlert}
          tone="warning"
        />
        <MetricCard
          label="Stations with a valid reading"
          value={`${formatInt(stationsWithReadings)} of ${formatInt(
            stationsTotal,
          )}`}
          note="Stations with at least one valid observation"
          icon={MapPin}
          tone="accent"
          compact
        />
      </dl>
    </section>
  );
}

type MonthlyPanelProps = {
  readonly months: readonly MonthBucket[];
};

function MonthlyPanel({ months }: MonthlyPanelProps) {
  const items: ColumnItem[] = months.map((m) => {
    const label = `${MONTHS[m.month - 1]} ${m.year}`;
    return {
      label: String(m.year),
      value: m.count,
      tooltip: `${label}: ${formatInt(m.count)} valid ${plural(
        m.count,
        "observation",
        "observations",
      )}`,
      showLabel: m.month === 1,
    };
  });
  const emptyMonths = months.filter((m) => m.count === 0).length;

  return (
    <Panel
      id="monthly-counts"
      title="Observations per month"
      description="Number of valid groundwater observations recorded in each calendar month. This counts observations, not groundwater depth."
      icon={Activity}
      prominent
    >
      {months.length === 0 ? (
        <EmptyState>No valid observations are available to count.</EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          <ColumnChart
            items={items}
            ariaLabel={`Valid observations per calendar month, from ${MONTHS[months[0].month - 1]} ${months[0].year} to ${MONTHS[months[months.length - 1].month - 1]} ${months[months.length - 1].year}`}
            yTitle="Valid observations (count per month)"
            xTitle="Calendar month (year labels mark each January)"
            labelHeader="Month"
            valueHeader="Valid observations"
            heightClass="h-64 sm:h-72"
          />
          <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-xs leading-relaxed text-foreground-muted">
            {formatInt(months.length)} calendar months from the first to the
            last month with a valid observation;{" "}
            {formatInt(emptyMonths)} of them have no valid observation. Hover a
            bar to see its month and count. Only valid observations are counted
            here, so these counts are not affected by how deep the water table
            was.
          </p>
        </div>
      )}
    </Panel>
  );
}

type YearlyPanelProps = {
  readonly years: readonly YearBucket[];
  readonly totalObservations: number;
  readonly firstDate: string | null;
  readonly lastDate: string | null;
};

function YearlyPanel({
  years,
  totalObservations,
  firstDate,
  lastDate,
}: YearlyPanelProps) {
  const items: ColumnItem[] = years.map((y) => ({
    label: String(y.year),
    value: y.count,
    tooltip: `${y.year}: ${formatInt(y.count)} valid ${plural(
      y.count,
      "observation",
      "observations",
    )} from ${formatInt(y.stations)} ${plural(y.stations, "station", "stations")}`,
    showLabel: true,
  }));

  const mayBePartial =
    firstDate !== null &&
    lastDate !== null &&
    (firstDate.slice(5) !== "01-01" || lastDate.slice(5) !== "12-31");

  return (
    <Panel
      id="yearly-counts"
      title="Observations per year"
      description="Number of valid groundwater observations in each calendar year, with the number of different stations observed."
      icon={CalendarRange}
    >
      {years.length === 0 ? (
        <EmptyState>No valid observations are available to count.</EmptyState>
      ) : (
        <div className="flex flex-col gap-5">
          <ColumnChart
            items={items}
            ariaLabel={`Valid observations per calendar year, ${years[0].year} to ${years[years.length - 1].year}`}
            yTitle="Valid observations (count per year)"
            xTitle="Calendar year"
            labelHeader="Year"
            valueHeader="Valid observations"
            srTable={false}
          />

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[28rem] border-collapse text-left text-xs">
              <caption className="sr-only">
                Valid observations and stations observed by calendar year
              </caption>
              <thead className="bg-surface-muted text-foreground-secondary">
                <tr>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Year
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium"
                  >
                    Valid observations
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium"
                  >
                    Stations observed
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium"
                  >
                    Share of valid observations
                  </th>
                </tr>
              </thead>
              <tbody className="text-foreground">
                {years.map((y) => (
                  <tr key={y.year} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-medium">
                      {y.year}
                    </th>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatInt(y.count)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatInt(y.stations)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {sharePercent(y.count, totalObservations).toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs leading-relaxed text-foreground-muted">
            {mayBePartial && firstDate !== null && lastDate !== null
              ? `The first valid observation is on ${formatIsoDate(
                  firstDate,
                )} and the last on ${formatIsoDate(
                  lastDate,
                )}, so the first and last calendar years may be only partly represented. `
              : ""}
            Differences between years reflect how many observations were
            recorded, not changes in groundwater depth.
          </p>
        </div>
      )}
    </Panel>
  );
}

type ObservationsPerStationPanelProps = {
  readonly histogram: readonly { observations: number; stations: number }[];
  readonly baselineOk: number;
  readonly baselineInsufficient: number;
  readonly minHistory: number;
  readonly stationsWithoutReadings: number;
};

function ObservationsPerStationPanel({
  histogram,
  baselineOk,
  baselineInsufficient,
  minHistory,
  stationsWithoutReadings,
}: ObservationsPerStationPanelProps) {
  const labelStep = histogram.length <= 24 ? 1 : Math.ceil(histogram.length / 12);
  const items: ColumnItem[] = histogram.map((h, index) => ({
    label: String(h.observations),
    value: h.stations,
    tooltip: `${formatInt(h.observations)} valid ${plural(
      h.observations,
      "reading",
      "readings",
    )}: ${formatInt(h.stations)} ${plural(h.stations, "station", "stations")}`,
    showLabel: index % labelStep === 0,
  }));

  return (
    <Panel
      id="observations-per-station"
      title="Observation coverage by station"
      description="How many stations have each number of valid readings. This describes data coverage, not groundwater depth."
      icon={ShieldCheck}
    >
      {histogram.length === 0 ? (
        <EmptyState>No station observations are available.</EmptyState>
      ) : (
        <div className="flex flex-col gap-5">
          <ColumnChart
            items={items}
            ariaLabel="Number of stations by count of valid readings per station"
            yTitle="Stations (count)"
            xTitle="Valid readings per station"
            labelHeader="Valid readings per station"
            valueHeader="Stations"
          />
          <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-xs leading-relaxed text-foreground-muted">
            Baseline status in the export: {formatInt(baselineOk)} stations
            have a baseline estimate and {formatInt(baselineInsufficient)} have
            insufficient history (minimum history setting: {formatInt(minHistory)}).
            {stationsWithoutReadings > 0
              ? ` ${formatInt(
                  stationsWithoutReadings,
                )} monitoring ${plural(
                  stationsWithoutReadings,
                  "station has",
                  "stations have",
                )} no valid reading and ${plural(
                  stationsWithoutReadings,
                  "is",
                  "are",
                )} not shown in the chart.`
              : ""}
          </p>
        </div>
      )}
    </Panel>
  );
}

type StationComparisonProps = {
  readonly rows: readonly StationStat[];
  readonly unit: string;
  readonly totalStationsWithReadings: number;
  readonly limit: number;
};

const COMPARISON_GRID =
  "sm:grid sm:grid-cols-[13rem_minmax(0,1fr)_9rem] sm:items-center sm:gap-5";

function StationComparison({
  rows,
  unit,
  totalStationsWithReadings,
  limit,
}: StationComparisonProps) {
  if (rows.length === 0) {
    return (
      <EmptyState>No station observations are available to compare.</EmptyState>
    );
  }

  const maxDepth = Math.max(...rows.map((r) => r.max));
  const { ticks, top, decimals } = niceScale(maxDepth, -1);
  const pct = (value: number): string => `${(value / top) * 100}%`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-border bg-surface-muted px-4 py-2.5 text-xs text-foreground-secondary">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2.5 w-4 rounded-sm bg-accent"
          />
          Mean of recorded readings ({unit})
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="relative inline-block h-2 w-4 border-x border-foreground-secondary"
          >
            <span className="absolute inset-x-0 top-1/2 h-px bg-foreground-secondary" />
          </span>
          Lowest to highest recorded reading
        </span>
      </div>

      <div className={["hidden", COMPARISON_GRID].join(" ")}>
        <p className="text-[11px] font-medium uppercase tracking-wide text-foreground-muted">
          Station
        </p>
        <div className="relative h-4">
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute -translate-x-1/2 text-[10px] tabular-nums text-foreground-muted"
              style={{ left: pct(tick) }}
            >
              {tick.toFixed(decimals)}
            </span>
          ))}
        </div>
        <p className="text-right text-[11px] font-medium uppercase tracking-wide text-foreground-muted">
          Mean and range
        </p>
      </div>

      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {rows.map((row) => (
          <li
            key={row.stationId}
            className={["flex flex-col gap-2 px-4 py-3", COMPARISON_GRID].join(
              " ",
            )}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {row.name}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-muted">
                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-medium tabular-nums text-foreground-secondary">
                  ID {row.stationId}
                </span>
                <span className="tabular-nums">
                  {formatInt(row.count)} valid{" "}
                  {plural(row.count, "reading", "readings")}
                </span>
              </p>
            </div>

            <div className="min-w-0">
              <div
                className="relative h-5"
                role="img"
                aria-label={`${row.name}, station ID ${row.stationId}: mean ${row.mean.toFixed(
                  2,
                )} ${unit}, lowest ${row.min.toFixed(2)}, highest ${row.max.toFixed(
                  2,
                )}, from ${row.count} valid readings`}
              >
                {ticks
                  .filter((tick) => tick > 0)
                  .map((tick) => (
                    <div
                      key={tick}
                      className="absolute inset-y-0 w-px bg-border"
                      style={{ left: pct(tick) }}
                    />
                  ))}
                <div className="absolute inset-y-0 left-0 w-px bg-border-strong" />
                <div
                  className="absolute inset-y-1 left-0 rounded-r-sm bg-accent"
                  style={{ width: pct(row.mean) }}
                  title={`Mean ${row.mean.toFixed(2)} ${unit}`}
                />
                <div
                  className="absolute top-1/2 h-2.5 -translate-y-1/2 border-x border-foreground-secondary"
                  style={{
                    left: pct(row.min),
                    width: pct(row.max - row.min),
                  }}
                  title={`Recorded range ${row.min.toFixed(2)} to ${row.max.toFixed(2)} ${unit}`}
                >
                  <div className="absolute inset-x-0 top-1/2 h-px bg-foreground-secondary" />
                </div>
              </div>
            </div>

            <div className="flex items-baseline gap-2 sm:flex-col sm:items-end sm:gap-0.5">
              <p className="text-sm font-semibold tabular-nums text-foreground">
                Mean {row.mean.toFixed(2)}{" "}
                <span className="text-xs font-normal text-foreground-muted">
                  {unit}
                </span>
              </p>
              <p className="text-xs tabular-nums text-foreground-muted">
                range {row.min.toFixed(2)} to {row.max.toFixed(2)}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-xs leading-relaxed text-foreground-muted">
        Showing the {formatInt(rows.length)} of{" "}
        {formatInt(totalStationsWithReadings)} stations with the most valid
        readings (limit {formatInt(limit)}), chosen by number of readings and
        not by depth, then ordered by mean depth. Each mean is a descriptive
        historical average of that one station&apos;s own recorded readings. It
        is not a forecast, and the stations are not combined into a district
        figure. Stations were observed on different dates, so their means are
        not measured over the same period. Larger {unit} values mean a deeper
        water table.
      </p>
    </div>
  );
}

function InterpretationNotes({
  unit,
  generatedAt,
  basis,
}: {
  readonly unit: string;
  readonly generatedAt: string | null;
  readonly basis: string;
}) {
  return (
    <Panel
      id="interpretation"
      title="Interpreting this page"
      description="What these charts show, and what they do not."
      icon={Sigma}
    >
      <ul className="grid grid-cols-1 gap-3 text-sm leading-relaxed text-foreground-secondary md:grid-cols-3">
        <li className="rounded-lg border border-border bg-surface-muted p-4">
          <span className="block font-semibold text-foreground">
            Counts are not depths.
          </span>
          <span className="mt-1 block">
            The monthly, yearly and coverage charts count observations. Only
            the station comparison shows groundwater depth, in {unit}.
          </span>
        </li>
        <li className="rounded-lg border border-border bg-surface-muted p-4">
          <span className="block font-semibold text-foreground">
            No trend is claimed.
          </span>
          <span className="mt-1 block">
            Observations are irregular and stations are observed on different
            dates, so this page makes no statement that groundwater is rising
            or falling.
          </span>
        </li>
        <li className="rounded-lg border border-border bg-surface-muted p-4">
          <span className="block font-semibold text-foreground">
            Data freshness.
          </span>
          <span className="mt-1 block">
            {generatedAt
              ? `Generated ${formatGeneratedAt(generatedAt)}. `
              : "The API does not provide a generation timestamp. "}
            This is not live monitoring. Period basis in the export: {basis}.
          </span>
        </li>
      </ul>
      <div className="mt-4 flex gap-3 rounded-lg border border-warning/30 bg-warning-soft p-3.5">
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warning"
        />
        <p className="text-sm text-foreground-secondary">
          This page describes recorded data only. It does not forecast
          groundwater levels or predict water shortage.
        </p>
      </div>
    </Panel>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (static: renders instantly and never fetches data)
   -------------------------------------------------------------------------- */
const METRIC_PLACEHOLDERS = [0, 1, 2, 3] as const;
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

function AnalyticsFallback() {
  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <p role="status" className="sr-only">
        Loading analytics
      </p>

      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-44 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Analytics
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
        id="monthly-counts-loading"
        title="Observations per month"
        description="Number of valid groundwater observations recorded in each calendar month. This counts observations, not groundwater depth."
        icon={Activity}
        prominent
      >
        <SkeletonBar className="h-64 w-full rounded-lg sm:h-72" />
      </Panel>

      <div className="grid grid-cols-1 gap-6 lg:gap-8 xl:grid-cols-2">
        <Panel
          id="yearly-counts-loading"
          title="Observations per year"
          description="Number of valid groundwater observations in each calendar year, with the number of different stations observed."
          icon={CalendarRange}
        >
          <SkeletonBar className="h-56 w-full rounded-lg" />
        </Panel>
        <Panel
          id="observations-per-station-loading"
          title="Observation coverage by station"
          description="How many stations have each number of valid readings. This describes data coverage, not groundwater depth."
          icon={ShieldCheck}
        >
          <SkeletonBar className="h-56 w-full rounded-lg" />
        </Panel>
      </div>

      <Panel
        id="station-comparison-loading"
        title="Station comparison"
        icon={MapPin}
      >
        <div aria-hidden="true" className="flex flex-col gap-3">
          <SkeletonBar className="h-8 w-full rounded-lg" />
          <SkeletonBar className="h-12 w-full rounded-lg" />
          <SkeletonBar className="h-12 w-full rounded-lg" />
          <SkeletonBar className="h-12 w-full rounded-lg" />
          <SkeletonBar className="h-12 w-full rounded-lg" />
        </div>
      </Panel>

      <Panel
        id="interpretation-loading"
        title="Interpreting this page"
        description="What these charts show, and what they do not."
        icon={Sigma}
      >
        <div
          aria-hidden="true"
          className="grid grid-cols-1 gap-3 md:grid-cols-3"
        >
          <SkeletonBar className="h-24 w-full rounded-lg" />
          <SkeletonBar className="h-24 w-full rounded-lg" />
          <SkeletonBar className="h-24 w-full rounded-lg" />
        </div>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Request-time content
   -------------------------------------------------------------------------- */
const COMPARISON_LIMIT = 15;

async function AnalyticsContent() {
  const [readingsPayload, baselinesPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getStationBaselines(),
    getGroundwaterSummary(),
  ]);

  const { metadata, readings } = readingsPayload;
  assertConsistentMetadata(metadata, baselinesPayload.metadata);

  const unit = metadata.groundwater_level_unit;
  const period = formatPeriod(summary.date_range);

  const months = buildMonthly(readings);
  const years = buildYearly(readings);
  const stationStats = buildStationStats(readings);
  const histogram = buildObservationHistogram(stationStats);

  let firstDate: string | null = null;
  let lastDate: string | null = null;
  for (const r of readings) {
    if (firstDate === null || r.record_date < firstDate) firstDate = r.record_date;
    if (lastDate === null || r.record_date > lastDate) lastDate = r.record_date;
  }

  // Selection is by observation count (not depth); display order is mean depth.
  const comparisonRows = [...stationStats]
    .sort((a, b) => b.count - a.count || a.stationId.localeCompare(b.stationId))
    .slice(0, COMPARISON_LIMIT)
    .sort((a, b) => b.mean - a.mean || a.stationId.localeCompare(b.stationId));

  const stationsWithoutReadings = Math.max(
    0,
    summary.unique_stations - stationStats.length,
  );

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <AnalyticsIntro
        district={metadata.district}
        state={metadata.state}
        unit={unit}
        period={period}
      />

      <CoverageMetrics
        totalRecords={summary.total_records}
        validObservations={summary.valid_observations}
        unavailableObservations={summary.unavailable_observations}
        stationsTotal={summary.unique_stations}
        stationsWithReadings={stationStats.length}
      />

      <MonthlyPanel months={months} />

      <div className="grid grid-cols-1 gap-6 lg:gap-8 xl:grid-cols-2">
        <YearlyPanel
          years={years}
          totalObservations={readings.length}
          firstDate={firstDate}
          lastDate={lastDate}
        />
        <ObservationsPerStationPanel
          histogram={histogram}
          baselineOk={summary.baseline_status_counts.ok}
          baselineInsufficient={summary.baseline_status_counts.insufficient_history}
          minHistory={baselinesPayload.metadata.min_history}
          stationsWithoutReadings={stationsWithoutReadings}
        />
      </div>

      <Panel
        id="station-comparison"
        title="Station comparison"
        description={`Descriptive historical average depth (${unit}) for the stations with the most valid readings. Not a forecast.`}
        icon={MapPin}
      >
        <StationComparison
          rows={comparisonRows}
          unit={unit}
          totalStationsWithReadings={stationStats.length}
          limit={COMPARISON_LIMIT}
        />
      </Panel>

      <InterpretationNotes
        unit={unit}
        generatedAt={metadata.generated_at}
        basis={summary.date_range.basis}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function AnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsFallback />}>
      <AnalyticsContent />
    </Suspense>
  );
}