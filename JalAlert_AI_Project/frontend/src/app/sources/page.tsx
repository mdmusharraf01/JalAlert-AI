// src/app/sources/page.tsx
import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  BookOpen,
  CalendarRange,
  CircleAlert,
  Clock,
  Database,
  GitBranch,
  Info,
  Layers,
  MapPin,
  RefreshCw,
  Ruler,
  Scale,
  Server,
  ShieldCheck,
  Sigma,
  TableProperties,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  getGroundwaterReadings,
  getGroundwaterSummary,
  getStationBaselines,
} from "../../lib/data/groundwater";
import type {
  GroundwaterMetadata,
  GroundwaterSummary,
} from "../../lib/types/groundwater";

/* ---------------------------------------------------------------------------
   Documented project facts that are not stored in the loaded data
   -------------------------------------------------------------------------- */
const MISSING_BLOCK_VILLAGE_VALUES = 22;
const MISSING_RL_MSL_VALUES = 1209;

const BASELINE_FUNCTION_SIGNATURE =
  "predict_next_observation_baseline(gw, as_of_date=None, min_history=5, station_ids=None)";

const API_ENDPOINTS = [
  { path: "/api/v1/groundwater/readings", note: "all pages" },
  { path: "/api/v1/predictions", note: null },
  { path: "/api/v1/analytics/overview", note: null },
  { path: "/api/v1/analytics/groundwater-levels", note: null },
] as const;

type EvaluationRow = {
  readonly id: string;
  readonly method: string;
  readonly kind: string;
  /** Exact values as recorded in the backtest; kept as strings so nothing is reformatted. */
  readonly mae: string;
  readonly rmse: string;
  readonly note?: string;
};

const EVALUATION: readonly EvaluationRow[] = [
  {
    id: "random_forest",
    method: "Random Forest",
    kind: "Machine-learning model",
    mae: "2.0691",
    rmse: "2.7821",
  },
  {
    id: "historical_mean",
    method: "Historical mean",
    kind: "Baseline",
    mae: "1.7080",
    rmse: "2.2788",
    note: "Method used for the baseline estimates in this app",
  },
  {
    id: "same_season",
    method: "Same-season",
    kind: "Conditional baseline",
    mae: "1.6977",
    rmse: "2.3638",
  },
  {
    id: "persistence",
    method: "Persistence",
    kind: "Baseline",
    mae: "1.9665",
    rmse: "2.6419",
  },
];

type DictionaryRow = {
  readonly field: string;
  readonly file: "Readings" | "Baselines";
  readonly meaning: string;
  readonly nullable: "Yes" | "No";
};

const DATA_DICTIONARY: readonly DictionaryRow[] = [
  {
    field: "station_id",
    file: "Readings",
    meaning:
      "Unique identifier of a monitoring station. Repeats across a station's readings. It is the only key used to join readings and baselines.",
    nullable: "No",
  },
  {
    field: "Station",
    file: "Readings",
    meaning: "Station display name.",
    nullable: "No",
  },
  {
    field: "record_date",
    file: "Readings",
    meaning: "Date of the observation (YYYY-MM-DD).",
    nullable: "No",
  },
  {
    field: "groundwater_level_m_bgl",
    file: "Readings",
    meaning:
      "Groundwater level as depth below ground level, in m bgl. Larger values mean a deeper water table.",
    nullable: "No",
  },
  {
    field: "Latitude, Longitude",
    file: "Readings",
    meaning: "Recorded station coordinates, used exactly as stored.",
    nullable: "No",
  },
  {
    field: "District, State, Tehsil",
    file: "Readings",
    meaning: "Administrative location of the station.",
    nullable: "No",
  },
  {
    field: "Block, Village",
    file: "Readings",
    meaning:
      "Finer administrative location. Shown as \u201cNot available\u201d where the value is null.",
    nullable: "Yes",
  },
  {
    field: "station_id",
    file: "Baselines",
    meaning: "Unique across the baseline records: one record per station.",
    nullable: "No",
  },
  {
    field: "latest_observed_date",
    file: "Baselines",
    meaning: "Date of the station's latest recorded observation.",
    nullable: "Yes",
  },
  {
    field: "latest_observed_level_m_bgl",
    file: "Baselines",
    meaning:
      "Latest recorded groundwater level, in m bgl. An observation, not an estimate.",
    nullable: "Yes",
  },
  {
    field: "predicted_level_m_bgl",
    file: "Baselines",
    meaning:
      "Historical-mean baseline estimate, in m bgl. Null when status is insufficient_history. Despite the field name, it is not a validated forecast.",
    nullable: "Yes",
  },
  {
    field: "history_std_m",
    file: "Baselines",
    meaning:
      "Standard deviation of the station's historical readings, in metres. Past variability only, not prediction confidence.",
    nullable: "Yes",
  },
  {
    field: "observation_count",
    file: "Baselines",
    meaning:
      "Observation count for the station, compared with the minimum history to set status.",
    nullable: "No",
  },
  {
    field: "status",
    file: "Baselines",
    meaning: "Either ok or insufficient_history.",
    nullable: "No",
  },
  {
    field: "forecast_method",
    file: "Baselines",
    meaning: "Method identifier recorded with each baseline record.",
    nullable: "No",
  },
];

const TOC = [
  { id: "dataset-overview", label: "Dataset overview" },
  { id: "coverage-dictionary", label: "Coverage and data dictionary" },
  { id: "data-quality", label: "Data quality and missing values" },
  { id: "pipeline", label: "Processing and data pipeline" },
  { id: "baseline-methodology", label: "Baseline methodology" },
  { id: "evaluation", label: "Model evaluation and limitations" },
  { id: "freshness", label: "Data freshness and caching" },
] as const;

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

function formatGeneratedAt(value: string | null): string {
  if (value === null) return "Not provided by API";

  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;

  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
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
   Building blocks
   -------------------------------------------------------------------------- */
function Code({ children }: { readonly children: ReactNode }) {
  return (
    <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.8125rem] text-foreground">
      {children}
    </code>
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

type DocSectionProps = {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  readonly intro?: ReactNode;
  readonly children: ReactNode;
};

function DocSection({ id, index, title, intro, children }: DocSectionProps) {
  const headingId = `${id}-heading`;

  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="min-w-0 scroll-mt-6 rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-8"
    >
      <div className="flex items-start gap-4">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-sm font-semibold text-accent tabular-nums"
        >
          {index}
        </span>
        <div className="min-w-0 max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            Section {index}
          </p>
          <h3
            id={headingId}
            className="mt-0.5 text-xl font-semibold tracking-tight text-foreground"
          >
            {title}
          </h3>
          {intro ? (
            <p className="mt-1.5 text-sm leading-relaxed text-foreground-secondary">
              {intro}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-6 flex flex-col gap-5">{children}</div>
    </section>
  );
}

function Card({
  title,
  icon: Icon,
  children,
}: {
  readonly title: string;
  readonly icon?: LucideIcon;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-surface-muted p-5">
      <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {Icon ? (
          <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
        ) : null}
        {title}
      </h4>
      <div className="mt-2 flex flex-col gap-2 text-sm leading-relaxed text-foreground-secondary">
        {children}
      </div>
    </div>
  );
}

function Callout({
  tone,
  children,
}: {
  readonly tone: "info" | "warning";
  readonly children: ReactNode;
}) {
  const isWarning = tone === "warning";
  const Icon = isWarning ? CircleAlert : Info;
  return (
    <div
      className={[
        "flex gap-3 rounded-lg border p-4",
        isWarning
          ? "border-warning/30 bg-warning-soft"
          : "border-border bg-surface-muted",
      ].join(" ")}
    >
      <Icon
        aria-hidden="true"
        className={[
          "mt-0.5 size-4 shrink-0",
          isWarning ? "text-warning" : "text-foreground-muted",
        ].join(" ")}
      />
      <div className="min-w-0 text-sm leading-relaxed text-foreground-secondary">
        {children}
      </div>
    </div>
  );
}

function FactList({
  items,
}: {
  readonly items: readonly { readonly label: string; readonly value: ReactNode }[];
}) {
  return (
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => (
        <div
          key={item.label}
          className="min-w-0 rounded-lg border border-border bg-surface-muted p-3.5"
        >
          <dt className="text-xs font-medium text-foreground-secondary">
            {item.label}
          </dt>
          <dd className="mt-1 break-words text-sm font-semibold text-foreground tabular-nums">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TableRegion({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="max-w-full overflow-x-auto rounded-lg border border-border bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {children}
    </div>
  );
}

const TH =
  "whitespace-nowrap border-b border-border-strong bg-surface-muted px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary";
const TD = "border-b border-border px-4 py-3 align-top";
const TBODY =
  "text-foreground [&>tr:hover]:bg-surface-muted [&>tr:last-child>*]:border-b-0";
const TABLE = "w-full border-separate border-spacing-0 text-left text-xs";
const ROW_HEADER_MONO = `${TD} whitespace-nowrap text-left font-mono font-medium text-foreground`;

/* ---------------------------------------------------------------------------
   Hero, metrics, contents
   -------------------------------------------------------------------------- */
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

type PageIntroProps = {
  readonly district: string;
  readonly state: string;
  readonly period: string;
  readonly unit: string;
  readonly generatedAt: string | null;
};

function PageIntro({
  district,
  state,
  period,
  unit,
  generatedAt,
}: PageIntroProps) {
  return (
    <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
      <div aria-hidden="true" className="h-1 bg-accent" />

      <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
        <div className="flex min-w-0 flex-col justify-center">
          <p className="inline-flex w-fit items-center gap-2 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground">
            <BookOpen aria-hidden="true" className="size-3.5" />
            <span>Documentation</span>
          </p>

          <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
            Data Sources &amp; Methodology
          </h2>

          <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
            How the groundwater dataset for {district} district, {state}, is
            structured, how it reaches this dashboard, and how the baseline
            estimates are calculated and evaluated. Where the evidence is
            limited, this page says so.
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
              icon={Clock}
              label="Generation timestamp"
              value={formatGeneratedAt(generatedAt)}
            />
          </dl>

          <p className="mt-1 border-t border-accent-foreground/15 pt-3.5 text-xs leading-relaxed text-accent-foreground/70">
            Recorded observations from the backend API, not live monitoring.
            Baseline values are historical-mean estimates, not validated
            forecasts.
          </p>
        </div>
      </div>
    </header>
  );
}

type OverviewMetricsProps = {
  readonly totalRecords: number;
  readonly validObservations: number;
  readonly stations: number;
  readonly period: string;
};

function OverviewMetrics({
  totalRecords,
  validObservations,
  stations,
  period,
}: OverviewMetricsProps) {
  return (
    <section aria-labelledby="dataset-metrics-heading">
      <h3 id="dataset-metrics-heading" className="sr-only">
        Dataset at a glance
      </h3>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Dataset size"
          value={formatInt(totalRecords)}
          note="Total rows"
          icon={Database}
          tone="neutral"
        />
        <MetricCard
          label="Valid observations"
          value={formatInt(validObservations)}
          note={`${sharePercent(validObservations, totalRecords).toFixed(
            1,
          )}% of rows have a groundwater level`}
          icon={TableProperties}
          tone="success"
        />
        <MetricCard
          label="Monitoring stations"
          value={formatInt(stations)}
          note="Unique station IDs"
          icon={MapPin}
          tone="accent"
        />
        <MetricCard
          label="Date coverage"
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

function TableOfContents() {
  return (
    <nav
      aria-label="On this page"
      className="rounded-xl border border-border bg-surface p-4 shadow-sm lg:sticky lg:top-6 lg:self-start"
    >
      <p className="px-2 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
        On this page
      </p>
      <ol className="mt-3 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2 lg:grid-cols-1">
        {TOC.map((item, index) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              className="flex gap-2 rounded-md px-2 py-1.5 text-foreground-secondary hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="font-medium text-accent tabular-nums">
                {index + 1}.
              </span>
              <span>{item.label}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/* ---------------------------------------------------------------------------
   Section 1 helper: schematic for the m bgl unit
   -------------------------------------------------------------------------- */
function DepthSchematic() {
  return (
    <figure className="min-w-0 rounded-lg border border-border bg-surface-muted p-5">
      <div
        aria-hidden="true"
        className="relative overflow-hidden rounded-lg border border-border bg-surface px-4 pb-4 pt-3"
      >
        <div className="border-b-2 border-dashed border-foreground-muted pb-1 text-[11px] font-medium text-foreground-muted">
          Ground surface (0)
        </div>
        <div className="mt-0 flex items-start gap-10 pl-4">
          <div className="flex flex-col items-center">
            <div className="h-10 w-8 rounded-b-md border border-accent bg-accent-soft" />
            <span className="mt-1.5 text-[11px] text-foreground-secondary">
              Smaller
            </span>
          </div>
          <div className="flex flex-col items-center">
            <div className="h-28 w-8 rounded-b-md border border-accent bg-accent-soft" />
            <span className="mt-1.5 text-[11px] text-foreground-secondary">
              Larger
            </span>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-xs leading-relaxed text-foreground-muted">
        Schematic only, not real measurements. Each bar is the distance from
        the ground surface down to the water level. A larger m bgl value is a
        longer bar: the water level is further below the surface, which means a
        deeper water table.
      </figcaption>
    </figure>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (static: no data access)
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

function SkeletonDocSection({ cards = 2 }: { readonly cards?: number }) {
  return (
    <div
      aria-hidden="true"
      className="rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-8"
    >
      <div className="flex items-start gap-4">
        <SkeletonBar className="size-10 shrink-0 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <SkeletonBar className="h-3 w-20" />
          <SkeletonBar className="h-6 w-64 max-w-full" />
          <SkeletonBar className="h-3 w-full max-w-xl" />
        </div>
      </div>

      <div
        className={[
          "mt-6 grid grid-cols-1 gap-5",
          cards > 1 ? "lg:grid-cols-2" : "",
        ].join(" ")}
      >
        {Array.from({ length: cards }, (_, index) => (
          <div
            key={index}
            className="rounded-lg border border-border bg-surface-muted p-5"
          >
            <SkeletonBar className="h-4 w-40 bg-border" />
            <div className="mt-3 flex flex-col gap-2">
              <SkeletonBar className="h-3 w-full bg-border" />
              <SkeletonBar className="h-3 w-full bg-border" />
              <SkeletonBar className="h-3 w-2/3 bg-border" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SourcesFallback() {
  return (
    <div className="flex flex-col gap-8 lg:gap-10" aria-busy="true">
      <p role="status" className="sr-only">
        Loading data sources and methodology…
      </p>

      <header className="overflow-hidden rounded-xl bg-foreground text-accent-foreground shadow-md">
        <div aria-hidden="true" className="h-1 bg-accent" />

        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-center">
            <SkeletonBar onDark className="h-6 w-36 rounded-full" />

            <h2 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]">
              Data Sources &amp; Methodology
            </h2>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-accent-foreground/75 sm:text-base">
              How the groundwater dataset is structured, how it reaches this
              dashboard, and how the baseline estimates are calculated and
              evaluated. Where the evidence is limited, this page says so.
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
              <SkeletonBar className="h-4 w-28 max-w-full" />
              <SkeletonBar className="mt-2 h-8 w-24" />
              <SkeletonBar className="mt-2 h-3 w-3/4" />
            </div>
          </div>
        ))}
      </div>

      <div
        aria-hidden="true"
        className="grid grid-cols-1 gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10"
      >
        <div className="hidden rounded-xl border border-border bg-surface p-4 shadow-sm lg:block lg:self-start">
          <SkeletonBar className="h-3 w-20" />
          <div className="mt-3 flex flex-col gap-2.5">
            {Array.from({ length: TOC.length }, (_, index) => (
              <SkeletonBar key={index} className="h-4 w-full" />
            ))}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-6 lg:gap-8">
          <SkeletonDocSection cards={2} />
          <SkeletonDocSection cards={1} />
          <SkeletonDocSection cards={2} />
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page content (async data access lives here, behind Suspense)
   -------------------------------------------------------------------------- */
async function SourcesContent() {
  const [readingsPayload, baselinesPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getStationBaselines(),
    getGroundwaterSummary(),
  ]);

  const readingsMeta = readingsPayload.metadata;
  const baselineMeta = baselinesPayload.metadata;

  assertConsistentMetadata(readingsMeta, baselineMeta);

  const unit = readingsMeta.groundwater_level_unit;
  const counts = summary.baseline_status_counts;
  const period = formatPeriod(summary.date_range);
  const sourceField = textOrNull(readingsMeta.source);
  const minHistory = baselineMeta.min_history;

  const bestMae = Math.min(...EVALUATION.map((row) => Number(row.mae)));
  const bestRmse = Math.min(...EVALUATION.map((row) => Number(row.rmse)));

  const pipelineSteps: readonly {
    readonly icon: LucideIcon;
    readonly title: string;
    readonly body: ReactNode;
  }[] = [
    {
      icon: Database,
      title: "Source dataset",
      body: (
        <>
          Groundwater-level records with the columns described above (
          {formatInt(summary.total_records)} rows).
        </>
      ),
    },
    {
      icon: Server,
      title: "FastAPI backend",
      body: (
        <>
          The backend serves the groundwater data the dashboard uses through
          the API endpoints listed below.
        </>
      ),
    },
    {
      icon: Layers,
      title: "Next.js server-side loader",
      body: (
        <>
          <Code>src/lib/data/groundwater.ts</Code> runs on the server and calls
          the backend with <Code>apiGet</Code> and <Code>apiGetAllPages</Code>.
          Four endpoints are fetched; the readings endpoint is fetched across
          all of its pages.
        </>
      ),
    },
    {
      icon: ShieldCheck,
      title: "Parsing and validation",
      body: (
        <>
          The loader parses and validates the responses, leaves out readings
          whose groundwater level is null (never converting them to zero), and
          cross-checks record counts, station IDs and min/max level
          statistics.
        </>
      ),
    },
    {
      icon: GitBranch,
      title: "Shared within a request",
      body: (
        <>
          The public getters share one <Code>loadSnapshot</Code> call through
          React <Code>cache()</Code>, so several getters in the same server
          render reuse the same loaded snapshot.
        </>
      ),
    },
    {
      icon: TableProperties,
      title: "Dashboard pages",
      body: (
        <>
          Pages call the getters and compare the shared metadata of the
          readings and baselines data before rendering, so a mismatch fails
          loudly instead of displaying inconsistent numbers.
        </>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-8 lg:gap-10">
      <PageIntro
        district={readingsMeta.district}
        state={readingsMeta.state}
        period={period}
        unit={unit}
        generatedAt={readingsMeta.generated_at}
      />

      <OverviewMetrics
        totalRecords={summary.total_records}
        validObservations={summary.valid_observations}
        stations={summary.unique_stations}
        period={period}
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
        <TableOfContents />

        <div className="flex min-w-0 flex-col gap-6 lg:gap-8">
          {/* 1 ------------------------------------------------------------ */}
          <DocSection
            id="dataset-overview"
            index={1}
            title="Dataset overview"
            intro={`The dashboard is built on groundwater-level monitoring records for ${readingsMeta.district} district, ${readingsMeta.state}, India. Each record is one observation at one monitoring station on one date.`}
          >
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Card title="What is m bgl?" icon={Layers}>
                <p>
                  Groundwater levels are recorded in{" "}
                  <strong className="font-semibold text-foreground">
                    metres below ground level ({unit})
                  </strong>
                  : the vertical distance from the ground surface down to the
                  water level in the monitoring well.
                </p>
                <p>
                  Because the number measures distance downward from the
                  surface,{" "}
                  <strong className="font-semibold text-foreground">
                    a larger value means a deeper water table
                  </strong>{" "}
                  and a smaller value means the water level is closer to the
                  surface. A larger number is therefore not &ldquo;more
                  water&rdquo;.
                </p>
              </Card>

              <DepthSchematic />
            </div>

            <Callout tone="info">
              <p>
                <span className="font-semibold text-foreground">
                  Provider attribution.
                </span>{" "}
                The project documentation provided for this page does not name
                the original dataset provider, licence or citation, so none is
                stated here. The metadata the loader builds carries a source
                field, shown verbatim below. The provider, licence and
                attribution wording should be confirmed from the original
                source.
              </p>
              <p className="mt-2">
                Source field in the metadata:{" "}
                {sourceField === null ? (
                  <span className="text-foreground-muted">{NOT_AVAILABLE}</span>
                ) : (
                  <span className="font-medium text-foreground">
                    {sourceField}
                  </span>
                )}
              </p>
            </Callout>
          </DocSection>

          {/* 2 ------------------------------------------------------------ */}
          <DocSection
            id="coverage-dictionary"
            index={2}
            title="Coverage and data dictionary"
            intro="What the dataset covers, and what the important columns and fields mean."
          >
            <FactList
              items={[
                {
                  label: "Area",
                  value: `${readingsMeta.district} district, ${readingsMeta.state}, India`,
                },
                {
                  label: "Total rows",
                  value: formatInt(summary.total_records),
                },
                {
                  label: "Valid groundwater-level observations",
                  value: formatInt(summary.valid_observations),
                },
                {
                  label: "Unavailable groundwater-level observations",
                  value: formatInt(summary.unavailable_observations),
                },
                {
                  label: "Unique monitoring stations",
                  value: formatInt(summary.unique_stations),
                },
                { label: "Date range", value: period },
                { label: "Unit", value: `${unit} (metres below ground level)` },
              ]}
            />

            <p className="max-w-3xl text-xs leading-relaxed text-foreground-muted">
              Range basis recorded in the summary:{" "}
              {textOrNull(summary.date_range.basis) ?? NOT_AVAILABLE}
            </p>

            <TableRegion label="Data dictionary table; scrolls horizontally on small screens">
              <table className={`${TABLE} min-w-[44rem]`}>
                <caption className="sr-only">
                  Data dictionary for the readings and baselines records.
                  Depths are in {unit}.
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className={TH}>Field</th>
                    <th scope="col" className={TH}>Record set</th>
                    <th scope="col" className={TH}>Meaning</th>
                    <th scope="col" className={TH}>Can be null</th>
                  </tr>
                </thead>
                <tbody className={TBODY}>
                  {DATA_DICTIONARY.map((row) => (
                    <tr key={`${row.file}-${row.field}`}>
                      <th scope="row" className={ROW_HEADER_MONO}>
                        {row.field}
                      </th>
                      <td className={`${TD} whitespace-nowrap`}>
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 font-medium text-foreground-secondary">
                          {row.file}
                        </span>
                      </td>
                      <td className={`${TD} min-w-[18rem] text-foreground-secondary`}>
                        {row.meaning}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>{row.nullable}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>

            <p className="max-w-3xl text-xs leading-relaxed text-foreground-muted">
              &ldquo;Readings&rdquo; are the per-observation groundwater
              records and &ldquo;Baselines&rdquo; are the per-station baseline
              records in the dashboard&apos;s data layer. The source dataset
              also contains an <Code>RL_MSL</Code> column; see the next
              section.
            </p>
          </DocSection>

          {/* 3 ------------------------------------------------------------ */}
          <DocSection
            id="data-quality"
            index={3}
            title="Data quality and missing values"
            intro="Known gaps in the dataset, and how this dashboard treats them."
          >
            <TableRegion label="Missing values table; scrolls horizontally on small screens">
              <table className={`${TABLE} min-w-[34rem]`}>
                <caption className="sr-only">
                  Missing values documented in the dataset
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className={TH}>Column</th>
                    <th scope="col" className={`${TH} text-right`}>
                      Missing values
                    </th>
                    <th scope="col" className={TH}>How the dashboard treats it</th>
                  </tr>
                </thead>
                <tbody className={TBODY}>
                  <tr>
                    <th scope="row" className={ROW_HEADER_MONO}>
                      groundwater_level_m_bgl
                    </th>
                    <td className={`${TD} text-right font-semibold tabular-nums`}>
                      {formatInt(summary.unavailable_observations)}
                    </td>
                    <td className={`${TD} min-w-[16rem] text-foreground-secondary`}>
                      These rows are not included as readings, and no level is
                      filled in for them.
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className={ROW_HEADER_MONO}>
                      Block / Village
                    </th>
                    <td className={`${TD} text-right font-semibold tabular-nums`}>
                      {formatInt(MISSING_BLOCK_VILLAGE_VALUES)}
                    </td>
                    <td className={`${TD} min-w-[16rem] text-foreground-secondary`}>
                      Kept as null. Shown as &ldquo;{NOT_AVAILABLE}&rdquo;
                      wherever these fields appear.
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className={ROW_HEADER_MONO}>
                      RL_MSL
                    </th>
                    <td className={`${TD} text-right font-semibold tabular-nums`}>
                      {formatInt(MISSING_RL_MSL_VALUES)}
                    </td>
                    <td className={`${TD} min-w-[16rem] text-foreground-secondary`}>
                      This equals the total row count, so the column has no
                      values. It is not used by the dashboard.
                    </td>
                  </tr>
                </tbody>
              </table>
            </TableRegion>

            <Callout tone="info">
              <p>
                <span className="font-semibold text-foreground">
                  Missing values are reported, not filled.
                </span>{" "}
                This frontend does not interpolate, estimate or substitute
                values for missing data. Null values stay null and are never
                converted to zero. Of {formatInt(summary.total_records)} rows,{" "}
                {formatInt(summary.valid_observations)} (
                {sharePercent(
                  summary.valid_observations,
                  summary.total_records,
                ).toFixed(1)}
                %) carry a groundwater level.
              </p>
            </Callout>
          </DocSection>

          {/* 4 ------------------------------------------------------------ */}
          <DocSection
            id="pipeline"
            index={4}
            title="Processing and data pipeline"
            intro="From the source dataset to the pages you see, in the order data moves."
          >
            <ol className="flex flex-col">
              {pipelineSteps.map((step, index) => (
                <li
                  key={step.title}
                  className="relative flex gap-4 pb-5 last:pb-0"
                >
                  {index < pipelineSteps.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-4 top-9 w-px bg-border-strong"
                    />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1 rounded-lg border border-border bg-surface-muted p-4 text-sm leading-relaxed text-foreground-secondary">
                    <p className="flex items-center gap-2 font-semibold text-foreground">
                      <step.icon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-accent"
                      />
                      {step.title}
                    </p>
                    <p className="mt-1 break-words">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Card title="Endpoints the loader fetches" icon={Server}>
                <ul className="flex flex-col gap-2">
                  {API_ENDPOINTS.map((endpoint) => (
                    <li
                      key={endpoint.path}
                      className="flex flex-wrap items-center gap-x-2 gap-y-1"
                    >
                      <Code>{endpoint.path}</Code>
                      {endpoint.note ? (
                        <span className="text-xs text-foreground-muted">
                          ({endpoint.note})
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Card>

              <Card title="What the loader does with the responses" icon={ShieldCheck}>
                <ul className="list-disc space-y-1 pl-5">
                  <li>Parses and validates each response.</li>
                  <li>
                    Excludes readings with a null groundwater level. They are
                    never converted to zero.
                  </li>
                  <li>
                    Cross-checks record counts, station IDs and min/max level
                    statistics.
                  </li>
                </ul>
              </Card>
            </div>
          </DocSection>

          {/* 5 ------------------------------------------------------------ */}
          <DocSection
            id="baseline-methodology"
            index={5}
            title="Baseline methodology"
            intro="How the station baseline estimates are calculated, and what they do and do not represent."
          >
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Card title="Historical mean baseline" icon={Sigma}>
                <p>
                  For each station with enough history, the baseline estimate
                  is the{" "}
                  <strong className="font-semibold text-foreground">
                    mean of that station&apos;s available valid readings
                  </strong>
                  , in {unit}. It summarises where the station&apos;s recorded
                  levels have typically been. It is not a model of trends,
                  seasons or rainfall.
                </p>
                <p>
                  Method identifier recorded in the data:{" "}
                  <Code>{baselineMeta.forecast_method}</Code>.
                </p>
              </Card>

              <Card title="Minimum history and status" icon={ShieldCheck}>
                <p>
                  A station needs at least{" "}
                  <strong className="font-semibold text-foreground">
                    {formatInt(minHistory)} valid observations
                  </strong>{" "}
                  to receive a baseline. Fewer than that gives status{" "}
                  <Code>insufficient_history</Code> and no estimate.
                </p>
                <p>
                  Of {formatInt(summary.unique_stations)} station baseline
                  records,{" "}
                  <strong className="font-semibold text-foreground tabular-nums">
                    {formatInt(counts.ok)}
                  </strong>{" "}
                  have status <Code>ok</Code> and{" "}
                  <strong className="font-semibold text-foreground tabular-nums">
                    {formatInt(counts.insufficient_history)}
                  </strong>{" "}
                  have status <Code>insufficient_history</Code>.
                </p>
              </Card>
            </div>

            <div className="min-w-0">
              <p className="mb-2 text-xs font-medium text-foreground-secondary">
                Baseline function in the Python code
              </p>
              <pre className="max-w-full overflow-x-auto rounded-lg border border-border bg-surface-muted p-3.5 font-mono text-xs leading-relaxed text-foreground">
                <code>{BASELINE_FUNCTION_SIGNATURE}</code>
              </pre>
              <p className="mt-2 max-w-3xl text-xs leading-relaxed text-foreground-muted">
                The default <Code>min_history=5</Code> matches the minimum
                history recorded in the metadata ({formatInt(minHistory)}). The
                function name contains &ldquo;predict&rdquo;, but its output is
                a historical-mean baseline estimate, not a validated forecast.
              </p>
            </div>

            <Callout tone="warning">
              <p>
                <span className="font-semibold text-foreground">
                  Historical standard deviation is variability, not
                  confidence.
                </span>{" "}
                <Code>history_std_m</Code> describes how widely a
                station&apos;s past readings have varied around their mean. It
                says nothing about how likely a future reading is to fall near
                the baseline, and it is not a confidence or prediction
                interval.
              </p>
            </Callout>
          </DocSection>

          {/* 6 ------------------------------------------------------------ */}
          <DocSection
            id="evaluation"
            index={6}
            title="Model evaluation and limitations"
            intro="A chronological backtest compared a Random Forest model with simple baselines. The Random Forest did not outperform the historical baselines."
          >
            <TableRegion label="Backtest results table; scrolls horizontally on small screens">
              <table className={`${TABLE} min-w-[36rem]`}>
                <caption className="sr-only">
                  Chronological backtest error metrics by method. Lower values
                  are better.
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className={TH}>Method</th>
                    <th scope="col" className={TH}>Type</th>
                    <th scope="col" className={`${TH} text-right`}>MAE</th>
                    <th scope="col" className={`${TH} text-right`}>RMSE</th>
                  </tr>
                </thead>
                <tbody className={TBODY}>
                  {EVALUATION.map((row) => (
                    <tr
                      key={row.id}
                      className={row.note ? "bg-accent-soft/40" : undefined}
                    >
                      <th
                        scope="row"
                        className={`${TD} text-left text-sm font-semibold text-foreground`}
                      >
                        {row.method}
                        {row.note ? (
                          <span className="mt-0.5 block text-[11px] font-normal text-foreground-muted">
                            {row.note}
                          </span>
                        ) : null}
                      </th>
                      <td className={`${TD} whitespace-nowrap text-foreground-secondary`}>
                        {row.kind}
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>
                        {row.mae}
                        {Number(row.mae) === bestMae ? (
                          <span className="ml-2 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                            Lowest MAE
                          </span>
                        ) : null}
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>
                        {row.rmse}
                        {Number(row.rmse) === bestRmse ? (
                          <span className="ml-2 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                            Lowest RMSE
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Card title="Reading the metrics">
                <p>
                  <strong className="font-semibold text-foreground">MAE</strong>{" "}
                  (mean absolute error) is the average size of the difference
                  between an estimate and the observed value.{" "}
                  <strong className="font-semibold text-foreground">RMSE</strong>{" "}
                  (root mean squared error) is similar but penalises large
                  differences more. Both are in the target&apos;s unit, {unit},
                  and lower is better.
                </p>
                <p>
                  The persistence baseline carries the last observed level
                  forward. The same-season baseline is recorded as a
                  conditional baseline.
                </p>
              </Card>

              <Card title="What the results show">
                <p>
                  The Random Forest has the highest MAE and the highest RMSE of
                  the four methods. The historical mean has the lowest RMSE and
                  the same-season baseline has the lowest MAE; the two are
                  close on MAE.
                </p>
                <p>
                  The details of the backtest split, such as dates and the
                  number of test observations, are not reproduced on this page.
                </p>
              </Card>
            </div>

            <Card title="Limitations" icon={Scale}>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  Baseline values are{" "}
                  <strong className="font-semibold text-foreground">
                    historical-mean estimates, not validated future forecasts
                  </strong>
                  . The backtest above is not evidence that they predict future
                  readings well.
                </li>
                <li>
                  The dataset does not support village-level shortage
                  prediction, and the dashboard computes no validated risk
                  score or shortage threshold.
                </li>
                <li>
                  Marker colours and status labels do not indicate water
                  shortage or risk.
                </li>
                <li>
                  Stations with insufficient history (
                  {formatInt(counts.insufficient_history)}) have no baseline at
                  all.
                </li>
              </ul>
            </Card>

            <Callout tone="warning">
              <p>
                <span className="font-semibold text-foreground">
                  Disclaimer recorded in the metadata:
                </span>{" "}
                {textOrNull(baselineMeta.disclaimer) ?? NOT_AVAILABLE}
              </p>
            </Callout>
          </DocSection>

          {/* 7 ------------------------------------------------------------ */}
          <DocSection
            id="freshness"
            index={7}
            title="Data freshness and caching"
            intro="The dashboard fetches groundwater data from the backend API. It does not stream live sensor measurements."
          >
            <FactList
              items={[
                {
                  label: "API generation timestamp",
                  value: formatGeneratedAt(readingsMeta.generated_at),
                },
                {
                  label: "Data kind",
                  value: readingsMeta.data_kind,
                },
                {
                  label: "Schema version",
                  value:
                    readingsMeta.schema_version === null
                      ? NOT_AVAILABLE
                      : String(readingsMeta.schema_version),
                },
              ]}
            />

            <Callout tone="warning">
              <p>
                <span className="font-semibold text-foreground">
                  No generation timestamp is available.
                </span>{" "}
                The frontend does not currently receive a generation timestamp
                from these API responses, so this page cannot state when the
                data was generated or how current it is. No API refresh
                schedule, source update schedule or cache duration is
                documented here.
              </p>
            </Callout>

            <Callout tone="info">
              <p>
                <span className="font-semibold text-foreground">
                  Not live data.
                </span>{" "}
                Every figure on this dashboard comes from the data the backend
                API returned to the server-side loader. These are recorded
                observations, not a live sensor feed.
              </p>
            </Callout>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Card title="Request-scoped caching, not a refresh schedule" icon={RefreshCw}>
                <p>
                  The public getters share <Code>loadSnapshot</Code> through
                  React <Code>cache()</Code>. This deduplicates loading: several
                  getters called during the same server render reuse one loaded
                  snapshot instead of calling the API repeatedly.
                </p>
                <p>
                  It is not a time-based cache. The loader configures no
                  revalidation interval, and this page does not claim how often
                  the backend data itself changes.
                </p>
              </Card>

              <Card title="What the dates on this page mean" icon={Clock}>
                <p>
                  The observation period ({period}) is the span between the
                  first and last recorded observation dates in the data. It
                  describes the observations, not when the data was retrieved
                  or generated.
                </p>
              </Card>
            </div>
          </DocSection>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function SourcesPage() {
  return (
    <Suspense fallback={<SourcesFallback />}>
      <SourcesContent />
    </Suspense>
  );
}