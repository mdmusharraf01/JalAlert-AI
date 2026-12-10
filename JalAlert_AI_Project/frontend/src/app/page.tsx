import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  CalendarRange,
  CircleAlert,
  Clock,
  Database,
  GitBranch,
  Layers,
  LineChart,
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

function formatGeneratedAt(value: string | null): string {
  if (value === null) return "Not provided by API";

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
          <Icon className="size-[18px]" strokeWidth={1.75} />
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

type SectionHeaderProps = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: LucideIcon;
};

function SectionHeader({
  id,
  title,
  description,
  icon: Icon,
}: SectionHeaderProps) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"
      >
        <Icon className="size-5" strokeWidth={1.75} />
      </span>

      <div className="min-w-0 max-w-3xl">
        <h3
          id={`${id}-heading`}
          className="text-xl font-semibold tracking-tight text-foreground"
        >
          {title}
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-foreground-secondary">
          {description}
        </p>
      </div>
    </div>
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
            compact ? "text-lg leading-7" : "text-3xl",
          ].join(" ")}
        >
          {value}
        </dd>
        <dd className="mt-1 text-xs text-foreground-muted">{note}</dd>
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
  readonly unit: string;
  readonly period: string;
  readonly generatedAt: string | null;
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
  district,
  state,
  unit,
  period,
  generatedAt,
}: PageIntroProps) {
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
            Groundwater Intelligence
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            This dashboard presents recorded groundwater observations across{" "}
            {district} district, {state}. Levels are measured as depth below
            ground level and reported in {unit}: larger values mean a deeper
            water table.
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
            <ContextRow icon={Ruler} label="Groundwater level unit" value={unit} />
            <ContextRow
              icon={Clock}
              label="Snapshot generated"
              value={formatGeneratedAt(generatedAt)}
            />
          </dl>

          <p className="mt-1 border-t border-accent-foreground/15 pt-3.5 text-xs leading-relaxed text-accent-foreground/70">
            Recorded observations from a generated snapshot. This is not live
            or real-time monitoring.
          </p>
        </div>
      </div>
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
          tone="accent"
        />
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
          label="Observation coverage"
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
    <section
      aria-labelledby="series-heading"
      className="min-w-0 rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-8"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <SectionHeader
          id="series"
          title="Groundwater levels over time"
          description={`Recorded historical observations by station, depth in ${unit}. Larger values mean a deeper water table.`}
          icon={LineChart}
        />

        <p className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-border bg-surface-muted px-3 py-1 text-xs font-medium text-foreground-secondary">
          <Ruler aria-hidden="true" className="size-3.5 text-accent" />
          <span>Depth in {unit}</span>
        </p>
      </div>

      <div className="mt-6 min-w-0">
        <GroundwaterSeriesChart readings={readings} unit={unit} />
      </div>
    </section>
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

type CoverageRowProps = {
  readonly dotClassName: string;
  readonly label: string;
  readonly count: number;
  readonly detail: string;
};

function CoverageRow({
  dotClassName,
  label,
  count,
  detail,
}: CoverageRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-3">
      <dt className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground-secondary">
        <span
          aria-hidden="true"
          className={["size-2.5 shrink-0 rounded-full", dotClassName].join(" ")}
        />
        <span className="min-w-0">{label}</span>
      </dt>
      <dd className="shrink-0 text-right">
        <span className="block text-base font-semibold text-foreground tabular-nums">
          {formatInt(count)}
        </span>
        <span className="block text-xs text-foreground-muted">{detail}</span>
      </dd>
    </div>
  );
}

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
      className="min-w-0"
    >
      <div className="flex flex-col gap-5">
        <div>
          <p className="text-4xl font-semibold tracking-tight text-foreground tabular-nums">
            {validSharePercent.toFixed(1)}%
          </p>
          <p className="mt-1 text-sm text-foreground-secondary">
            of {formatInt(totalRecords)} records have a valid groundwater-level
            value.
          </p>
        </div>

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

        <dl className="divide-y divide-border rounded-lg border border-border">
          <CoverageRow
            dotClassName="bg-accent"
            label="Valid observations"
            count={validObservations}
            detail={`${validSharePercent.toFixed(1)}% of records`}
          />
          <CoverageRow
            dotClassName="bg-warning"
            label="Unavailable groundwater levels"
            count={unavailableObservations}
            detail={`${unavailableSharePercent.toFixed(1)}% of records`}
          />
          <CoverageRow
            dotClassName="bg-foreground-muted"
            label="Total records"
            count={totalRecords}
            detail="All rows"
          />
        </dl>

        <p className="text-sm leading-relaxed text-foreground-secondary">
          {formatInt(unavailableObservations)} of {formatInt(totalRecords)}{" "}
          records have no valid groundwater-level value. These records are
          counted in the dataset summary but are not included in the readings
          snapshot this dashboard displays.
        </p>

        <p className="text-xs leading-relaxed text-foreground-muted">
          Counts come from the dataset summary: {formatInt(totalRecords)}{" "}
          records from {formatInt(stations)} stations, of which{" "}
          {formatInt(validObservations)} have a valid groundwater-level value.
        </p>
      </div>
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
  readonly generatedAt: string | null;
};

type ApproachCardProps = {
  readonly icon: LucideIcon;
  readonly badge: string;
  readonly selected?: boolean;
  readonly title: string;
  readonly children: ReactNode;
};

function ApproachCard({
  icon: Icon,
  badge,
  selected = false,
  title,
  children,
}: ApproachCardProps) {
  return (
    <div
      className={[
        "flex flex-col rounded-xl border bg-surface p-5 shadow-sm",
        selected ? "border-accent" : "border-border",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-3">
        <span
          aria-hidden="true"
          className={[
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            selected
              ? "bg-accent-soft text-accent"
              : "bg-surface-muted text-foreground-secondary",
          ].join(" ")}
        >
          <Icon className="size-[18px]" strokeWidth={1.75} />
        </span>
        <span
          className={[
            "rounded-full px-2.5 py-0.5 text-xs font-medium",
            selected
              ? "bg-accent text-accent-foreground"
              : "bg-surface-muted text-foreground-secondary",
          ].join(" ")}
        >
          {badge}
        </span>
      </div>

      <h4 className="mt-4 text-base font-semibold tracking-tight text-foreground">
        {title}
      </h4>
      <div className="mt-2 flex flex-col gap-2 text-sm leading-relaxed text-foreground-secondary">
        {children}
      </div>
    </div>
  );
}

function MethodologyCard({
  forecastMethod,
  minHistory,
  disclaimer,
  generatedAt,
}: MethodologyCardProps) {
  return (
    <section
      aria-labelledby="methodology-heading"
      className="flex flex-col gap-6"
    >
      <SectionHeader
        id="methodology"
        title="Estimate methodology"
        description="How station estimates are produced, and what they are not."
        icon={Sigma}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ApproachCard
          icon={Sigma}
          badge="Method in use"
          selected
          title="Historical mean"
        >
          <p>
            Station estimates use the{" "}
            <strong className="font-semibold text-foreground">
              historical mean
            </strong>{" "}
            of each station&apos;s earlier recorded readings.
          </p>
        </ApproachCard>

        <ApproachCard
          icon={Layers}
          badge="Requirement"
          title={`${formatInt(minHistory)} valid readings`}
        >
          <p>
            By default, a station needs at least {formatInt(minHistory)} valid
            historical readings to receive an estimate. Stations with fewer
            have no estimate.
          </p>
        </ApproachCard>

        <ApproachCard
          icon={GitBranch}
          badge="Tested, not selected"
          title="Random Forest"
        >
          <p>
            A Random Forest model was also tested. In chronological
            backtesting it did not outperform the historical baselines, so it
            is not used.
          </p>
        </ApproachCard>
      </div>

      <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-xs leading-relaxed text-foreground-muted">
        Method identifier in the data:{" "}
        <span className="font-medium text-foreground">{forecastMethod}</span>.
        {generatedAt
          ? ` Baseline snapshot generated ${formatGeneratedAt(generatedAt)}.`
          : " The API does not provide a baseline generation timestamp."}
      </p>

      <div className="flex gap-4 rounded-xl border border-warning/30 bg-warning-soft p-5 sm:p-6">
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-warning"
        />
        <div className="min-w-0 text-sm leading-relaxed text-foreground-secondary">
          <p className="text-base font-semibold text-foreground">
            A baseline estimate is not a validated forecast.
          </p>
          <p className="mt-1.5">
            It is not a water-shortage or village-level prediction, and it
            implies no target survey date. Treat values as indicative only.
          </p>
          <p className="mt-2 text-xs">{disclaimer}</p>
        </div>
      </div>
    </section>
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
  const totalWithBaselineRecord = counts.ok + counts.insufficient_history;
  const availableShare = sharePercent(counts.ok, totalWithBaselineRecord);
  const insufficientShare = sharePercent(
    counts.insufficient_history,
    totalWithBaselineRecord,
  );

  return (
    <section
      aria-labelledby="baselines-heading"
      className="flex flex-col gap-6"
    >
      <SectionHeader
        id="baselines"
        title="Station baseline estimates"
        description="Values are historical-mean baseline estimates, not validated forecasts or water-shortage predictions. Stations with insufficient history do not receive an estimate."
        icon={MapPin}
      />

      <div className="flex min-w-0 flex-col gap-6 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-6">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex gap-3 rounded-lg border border-accent/20 bg-accent-soft p-4">
            <ShieldCheck
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-accent"
              strokeWidth={1.75}
            />
            <div className="min-w-0">
              <dt className="text-sm font-medium text-foreground-secondary">
                Baseline estimate available
              </dt>
              <dd className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
                {formatInt(counts.ok)}
              </dd>
              <dd className="text-xs text-foreground-muted">
                stations ({availableShare.toFixed(1)}% of{" "}
                {formatInt(totalWithBaselineRecord)} with a baseline record)
              </dd>
            </div>
          </div>

          <div className="flex gap-3 rounded-lg border border-warning/30 bg-warning-soft p-4">
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-warning"
              strokeWidth={1.75}
            />
            <div className="min-w-0">
              <dt className="text-sm font-medium text-foreground-secondary">
                Insufficient history
              </dt>
              <dd className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
                {formatInt(counts.insufficient_history)}
              </dd>
              <dd className="text-xs text-foreground-muted">
                stations with fewer than {formatInt(minHistory)} valid readings
                have no estimate ({insufficientShare.toFixed(1)}%)
              </dd>
            </div>
          </div>
        </dl>

        <div className="min-w-0">
          <StationBaselineTable
            stations={stations}
            readings={readings}
            unit={unit}
            forecastMethod={forecastMethod}
            disclaimer={disclaimer}
          />
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (synchronous, mirrors the dashboard layout)
   -------------------------------------------------------------------------- */
const METRIC_PLACEHOLDERS = [0, 1, 2, 3] as const;
const APPROACH_PLACEHOLDERS = [0, 1, 2] as const;
const TABLE_ROW_PLACEHOLDERS = [0, 1, 2, 3, 4, 5] as const;
const COVERAGE_ROW_PLACEHOLDERS = [0, 1, 2] as const;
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

type SkeletonPanelProps = {
  readonly children: ReactNode;
  readonly className?: string;
};

function SkeletonPanel({ children, className }: SkeletonPanelProps) {
  return (
    <div
      aria-hidden="true"
      className={[
        "rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-6",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-start gap-3">
        <SkeletonBar className="mt-0.5 size-9 shrink-0 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
          <SkeletonBar className="h-4 w-48 max-w-full" />
          <SkeletonBar className="h-3 w-72 max-w-full" />
        </div>
      </div>

      <div className="mt-5">{children}</div>
    </div>
  );
}

function SkeletonSectionHeader() {
  return (
    <div aria-hidden="true" className="flex items-start gap-3">
      <SkeletonBar className="mt-0.5 size-10 shrink-0 rounded-lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
        <SkeletonBar className="h-5 w-56 max-w-full" />
        <SkeletonBar className="h-3 w-96 max-w-full" />
      </div>
    </div>
  );
}

function OverviewFallback() {
  return (
    <>
      <p role="status" className="sr-only">
        Loading groundwater overview
      </p>

      {/* Hero */}
      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-44 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Groundwater Intelligence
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

      {/* Key metrics */}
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

      {/* Chart and coverage */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_21rem] xl:gap-8">
        <div
          aria-hidden="true"
          className="min-w-0 rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-8"
        >
          <SkeletonSectionHeader />
          <SkeletonBar className="mt-6 h-72 w-full rounded-lg sm:h-96" />
        </div>

        <SkeletonPanel className="min-w-0">
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <SkeletonBar className="h-9 w-24" />
              <SkeletonBar className="h-4 w-full" />
            </div>
            <SkeletonBar className="h-3 w-full rounded-full" />
            <div className="divide-y divide-border rounded-lg border border-border">
              {COVERAGE_ROW_PLACEHOLDERS.map((index) => (
                <div
                  key={index}
                  className="flex items-center justify-between gap-3 px-3.5 py-3"
                >
                  <SkeletonBar className="h-4 w-32" />
                  <SkeletonBar className="h-8 w-14" />
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <SkeletonBar className="h-4 w-full" />
              <SkeletonBar className="h-4 w-4/5" />
            </div>
          </div>
        </SkeletonPanel>
      </div>

      {/* Methodology */}
      <div className="flex flex-col gap-6">
        <SkeletonSectionHeader />

        <div
          aria-hidden="true"
          className="grid grid-cols-1 gap-4 lg:grid-cols-3"
        >
          {APPROACH_PLACEHOLDERS.map((index) => (
            <div
              key={index}
              className="flex flex-col rounded-xl border border-border bg-surface p-5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-3">
                <SkeletonBar className="size-9 rounded-lg" />
                <SkeletonBar className="h-5 w-24 rounded-full" />
              </div>
              <SkeletonBar className="mt-4 h-5 w-36" />
              <div className="mt-3 flex flex-col gap-2">
                <SkeletonBar className="h-4 w-full" />
                <SkeletonBar className="h-4 w-5/6" />
                <SkeletonBar className="h-4 w-2/3" />
              </div>
            </div>
          ))}
        </div>

        <SkeletonBar className="h-10 w-full rounded-lg" />

        <div
          aria-hidden="true"
          className="flex flex-col gap-2 rounded-xl border border-border bg-warning-soft p-5 sm:p-6"
        >
          <SkeletonBar className="h-5 w-72 max-w-full" />
          <SkeletonBar className="h-4 w-full" />
          <SkeletonBar className="h-4 w-4/5" />
        </div>
      </div>

      {/* Station baselines */}
      <div className="flex flex-col gap-6">
        <SkeletonSectionHeader />

        <div
          aria-hidden="true"
          className="flex min-w-0 flex-col gap-6 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-6"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-border p-4">
              <SkeletonBar className="h-4 w-40 max-w-full" />
              <SkeletonBar className="mt-2 h-7 w-16" />
              <SkeletonBar className="mt-2 h-3 w-56 max-w-full" />
            </div>
            <div className="rounded-lg border border-border p-4">
              <SkeletonBar className="h-4 w-40 max-w-full" />
              <SkeletonBar className="mt-2 h-7 w-16" />
              <SkeletonBar className="mt-2 h-3 w-56 max-w-full" />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <SkeletonBar className="h-10 w-full rounded-lg" />
            {TABLE_ROW_PLACEHOLDERS.map((index) => (
              <SkeletonBar key={index} className="h-9 w-full" />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------------------
   Request-time dashboard content
   -------------------------------------------------------------------------- */
async function OverviewContent() {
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
    <>
      <PageIntro
        district={readingsMeta.district}
        state={readingsMeta.state}
        unit={readingsMeta.groundwater_level_unit}
        period={period}
        generatedAt={readingsMeta.generated_at}
      />

      <KeyMetrics
        stations={summary.unique_stations}
        totalRecords={summary.total_records}
        validObservations={summary.valid_observations}
        period={period}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_21rem] xl:gap-8">
        <GroundwaterSeriesPanel
          readings={chartReadings}
          unit={readingsMeta.groundwater_level_unit}
        />

        <CoverageCard
          totalRecords={summary.total_records}
          validObservations={summary.valid_observations}
          unavailableObservations={summary.unavailable_observations}
          stations={summary.unique_stations}
        />
      </div>

      <MethodologyCard
        forecastMethod={baselineMeta.forecast_method}
        minHistory={baselineMeta.min_history}
        disclaimer={baselineMeta.disclaimer}
        generatedAt={baselineMeta.generated_at}
      />

      <BaselinePanel
        stations={baselinesPayload.stations}
        readings={readingsPayload.readings}
        counts={summary.baseline_status_counts}
        unit={readingsMeta.groundwater_level_unit}
        forecastMethod={baselineMeta.forecast_method}
        minHistory={baselineMeta.min_history}
        disclaimer={baselineMeta.disclaimer}
      />
    </>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function OverviewPage() {
  return (
    <div className="flex flex-col gap-8 lg:gap-10">
      <Suspense fallback={<OverviewFallback />}>
        <OverviewContent />
      </Suspense>
    </div>
  );
}