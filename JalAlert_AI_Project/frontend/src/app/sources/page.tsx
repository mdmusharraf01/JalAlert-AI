// src/app/sources/page.tsx
import type { ReactNode } from "react";
import {
  CalendarRange,
  CircleAlert,
  Database,
  FileJson,
  GitBranch,
  Info,
  Layers,
  MapPin,
  RefreshCw,
  Scale,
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
   Documented project facts that are not stored in the generated snapshots
   -------------------------------------------------------------------------- */
const MISSING_BLOCK_VILLAGE_VALUES = 22;
const MISSING_RL_MSL_VALUES = 1209;
const REVALIDATION_DAYS = 30;

const BASELINE_FUNCTION_SIGNATURE =
  "predict_next_observation_baseline(gw, as_of_date=None, min_history=5, station_ids=None)";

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
    meaning: "Unique across the baselines file: one record per station.",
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
    meaning: "Latest recorded groundwater level, in m bgl. An observation, not an estimate.",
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
  { id: "pipeline", label: "Processing and export pipeline" },
  { id: "baseline-methodology", label: "Baseline methodology" },
  { id: "evaluation", label: "Model evaluation and limitations" },
  { id: "freshness", label: "Snapshot freshness and reproducibility" },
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

function formatGeneratedAt(value: string): string {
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
const PROSE = "max-w-3xl text-sm leading-relaxed text-foreground-secondary";

function Code({ children }: { readonly children: ReactNode }) {
  return (
    <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.8125rem] text-foreground">
      {children}
    </code>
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
      className="scroll-mt-6 border-t border-border pt-8 first:border-t-0 first:pt-0"
    >
      <p className="text-xs font-semibold uppercase tracking-wider text-accent">
        Section {index}
      </p>
      <h3
        id={headingId}
        className="mt-1 text-xl font-semibold tracking-tight text-foreground"
      >
        {title}
      </h3>
      {intro ? (
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-foreground-secondary sm:text-base">
          {intro}
        </p>
      ) : null}
      <div className="mt-5 flex flex-col gap-5">{children}</div>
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
    <div className="rounded-xl border border-border bg-surface p-5 shadow-sm">
      <h4 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {Icon ? (
          <Icon aria-hidden="true" className="size-4 text-accent" />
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
  const Icon = tone === "warning" ? CircleAlert : Info;
  return (
    <div
      className={[
        "flex gap-3 rounded-lg border border-border p-3.5",
        tone === "warning" ? "bg-warning-soft" : "bg-surface-muted",
      ].join(" ")}
    >
      <Icon
        aria-hidden="true"
        className={[
          "mt-0.5 size-4 shrink-0",
          tone === "warning" ? "text-warning" : "text-foreground-muted",
        ].join(" ")}
      />
      <div className="text-sm leading-relaxed text-foreground-secondary">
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
          className="rounded-lg border border-border bg-surface p-3"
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
      className="overflow-x-auto rounded-lg border border-border bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {children}
    </div>
  );
}

const TH = "whitespace-nowrap px-3 py-2.5 font-medium";
const TD = "px-3 py-2.5 align-top";

/* ---------------------------------------------------------------------------
   Page introduction, metrics, contents
   -------------------------------------------------------------------------- */
function PageIntro({
  district,
  state,
}: {
  readonly district: string;
  readonly state: string;
}) {
  return (
    <header className="max-w-3xl">
      <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
        Data Sources &amp; Methodology
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
        How the groundwater dataset for {district} district, {state}, is
        structured, how it reaches this dashboard, and how the baseline
        estimates are calculated and evaluated. Where the evidence is limited,
        this page says so.
      </p>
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
        />
        <MetricCard
          label="Valid observations"
          value={formatInt(validObservations)}
          note={`${sharePercent(validObservations, totalRecords).toFixed(
            1,
          )}% of rows have a groundwater level`}
          icon={TableProperties}
        />
        <MetricCard
          label="Monitoring stations"
          value={formatInt(stations)}
          note="Unique station IDs"
          icon={MapPin}
        />
        <MetricCard
          label="Date coverage"
          value={period}
          note="First to last observation date"
          icon={CalendarRange}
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
      <p className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
        On this page
      </p>
      <ol className="mt-3 flex flex-col gap-1.5 text-sm">
        {TOC.map((item, index) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              className="flex gap-2 rounded-md px-2 py-1 text-foreground-secondary hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="text-foreground-muted tabular-nums">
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
    <figure>
      <div
        aria-hidden="true"
        className="relative overflow-hidden rounded-lg border border-border bg-surface-muted px-4 pb-4 pt-3"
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
      <figcaption className="mt-2 text-xs leading-relaxed text-foreground-muted">
        Schematic only, not real measurements. Each bar is the distance from
        the ground surface down to the water level. A larger m bgl value is a
        longer bar: the water level is further below the surface, which means a
        deeper water table.
      </figcaption>
    </figure>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default async function SourcesPage() {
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

  return (
    <div className="flex flex-col gap-8 lg:gap-10">
      <PageIntro district={readingsMeta.district} state={readingsMeta.state} />

      <OverviewMetrics
        totalRecords={summary.total_records}
        validObservations={summary.valid_observations}
        stations={summary.unique_stations}
        period={period}
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10">
        <TableOfContents />

        <div className="flex min-w-0 flex-col gap-10">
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
                stated here. The snapshot metadata carries a source field,
                shown verbatim below. The provider, licence and attribution
                wording should be confirmed from the original source file.
              </p>
              <p className="mt-2">
                Source field in the snapshot metadata:{" "}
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
            intro="What the dataset covers, and what the important columns and snapshot fields mean."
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
              Range basis recorded in the snapshot summary:{" "}
              {textOrNull(summary.date_range.basis) ?? NOT_AVAILABLE}
            </p>

            <TableRegion label="Data dictionary table; scrolls horizontally on small screens">
              <table className="w-full min-w-[44rem] border-collapse text-left text-xs">
                <caption className="sr-only">
                  Data dictionary for the readings and baselines snapshot files.
                  Depths are in {unit}.
                </caption>
                <thead className="bg-surface-muted text-foreground-secondary">
                  <tr>
                    <th scope="col" className={TH}>Field</th>
                    <th scope="col" className={TH}>File</th>
                    <th scope="col" className={TH}>Meaning</th>
                    <th scope="col" className={TH}>Can be null</th>
                  </tr>
                </thead>
                <tbody className="text-foreground">
                  {DATA_DICTIONARY.map((row) => (
                    <tr
                      key={`${row.file}-${row.field}`}
                      className="border-t border-border"
                    >
                      <th
                        scope="row"
                        className={`${TD} whitespace-nowrap font-mono font-medium`}
                      >
                        {row.field}
                      </th>
                      <td className={`${TD} whitespace-nowrap text-foreground-muted`}>
                        {row.file}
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
              &ldquo;Readings&rdquo; is <Code>groundwater-readings.json</Code>{" "}
              and &ldquo;Baselines&rdquo; is <Code>station-baselines.json</Code>
              . The source dataset also contains an <Code>RL_MSL</Code> column;
              see the next section.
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
              <table className="w-full min-w-[34rem] border-collapse text-left text-xs">
                <caption className="sr-only">
                  Missing values documented in the dataset
                </caption>
                <thead className="bg-surface-muted text-foreground-secondary">
                  <tr>
                    <th scope="col" className={TH}>Column</th>
                    <th scope="col" className={`${TH} text-right`}>
                      Missing values
                    </th>
                    <th scope="col" className={TH}>How the dashboard treats it</th>
                  </tr>
                </thead>
                <tbody className="text-foreground">
                  <tr className="border-t border-border">
                    <th scope="row" className={`${TD} whitespace-nowrap font-mono font-medium`}>
                      groundwater_level_m_bgl
                    </th>
                    <td className={`${TD} text-right tabular-nums`}>
                      {formatInt(summary.unavailable_observations)}
                    </td>
                    <td className={`${TD} text-foreground-secondary`}>
                      These rows are not included as readings in the readings
                      snapshot, and no level is filled in for them.
                    </td>
                  </tr>
                  <tr className="border-t border-border">
                    <th scope="row" className={`${TD} whitespace-nowrap font-mono font-medium`}>
                      Block / Village
                    </th>
                    <td className={`${TD} text-right tabular-nums`}>
                      {formatInt(MISSING_BLOCK_VILLAGE_VALUES)}
                    </td>
                    <td className={`${TD} text-foreground-secondary`}>
                      Kept as null. Shown as &ldquo;{NOT_AVAILABLE}&rdquo;
                      wherever these fields appear.
                    </td>
                  </tr>
                  <tr className="border-t border-border">
                    <th scope="row" className={`${TD} whitespace-nowrap font-mono font-medium`}>
                      RL_MSL
                    </th>
                    <td className={`${TD} text-right tabular-nums`}>
                      {formatInt(MISSING_RL_MSL_VALUES)}
                    </td>
                    <td className={`${TD} text-foreground-secondary`}>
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
            title="Processing and export pipeline"
            intro="From the source dataset to the pages you see, in the order data moves."
          >
            <ol className="flex flex-col gap-3">
              {[
                {
                  icon: Database,
                  title: "Source dataset",
                  body: (
                    <>
                      Groundwater-level records with the columns described
                      above ({formatInt(summary.total_records)} rows).
                    </>
                  ),
                },
                {
                  icon: GitBranch,
                  title: "Python exporter",
                  body: (
                    <>
                      <Code>scripts/export_frontend_data.py</Code> generates the
                      two frontend files. The baseline file holds one record per
                      station, produced by the historical-mean method described
                      in section 5.
                    </>
                  ),
                },
                {
                  icon: FileJson,
                  title: "Generated snapshots",
                  body: (
                    <>
                      <Code>public/data/groundwater-readings.json</Code> and{" "}
                      <Code>public/data/station-baselines.json</Code>.
                    </>
                  ),
                },
                {
                  icon: Layers,
                  title: "Server-side loading and validation",
                  body: (
                    <>
                      <Code>src/lib/data/groundwater.ts</Code> is a server-only
                      module that reads the files from disk, validates them and
                      returns typed data to the pages.
                    </>
                  ),
                },
                {
                  icon: TableProperties,
                  title: "Dashboard pages",
                  body: (
                    <>
                      Pages compare the shared metadata of both files before
                      rendering, so a mismatched pair of snapshots fails loudly
                      instead of displaying inconsistent numbers.
                    </>
                  ),
                },
              ].map((step, index) => (
                <li
                  key={step.title}
                  className="flex gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-sm font-semibold text-accent tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 text-sm leading-relaxed text-foreground-secondary">
                    <p className="flex items-center gap-2 font-semibold text-foreground">
                      <step.icon
                        aria-hidden="true"
                        className="size-4 text-foreground-muted"
                      />
                      {step.title}
                    </p>
                    <p className="mt-0.5">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <Card title="Checks the loader runs on every snapshot">
              <ul className="list-disc space-y-1 pl-5">
                <li>Required fields are present and have the expected types.</li>
                <li>Dates are valid YYYY-MM-DD calendar dates.</li>
                <li>Latitude and longitude fall within valid ranges.</li>
                <li>
                  <Code>station_id</Code> is unique in the baselines file.
                </li>
                <li>
                  Record counts match the snapshot summary (valid observations,
                  unique stations).
                </li>
                <li>
                  Baseline status counts match the summary&apos;s{" "}
                  <Code>baseline_status_counts</Code>.
                </li>
              </ul>
            </Card>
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

              <Card title="Minimum history and status" icon={ShieldIcon}>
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

            <div>
              <p className="mb-2 text-xs font-medium text-foreground-secondary">
                Baseline function in the Python code
              </p>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface-muted p-3.5 font-mono text-xs leading-relaxed text-foreground">
                <code>{BASELINE_FUNCTION_SIGNATURE}</code>
              </pre>
              <p className="mt-2 max-w-3xl text-xs leading-relaxed text-foreground-muted">
                The default <Code>min_history=5</Code> matches the minimum
                history recorded in the snapshot metadata (
                {formatInt(minHistory)}). The function name contains
                &ldquo;predict&rdquo;, but its output is a historical-mean
                baseline estimate, not a validated forecast.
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
              <table className="w-full min-w-[36rem] border-collapse text-left text-xs">
                <caption className="sr-only">
                  Chronological backtest error metrics by method. Lower values
                  are better.
                </caption>
                <thead className="bg-surface-muted text-foreground-secondary">
                  <tr>
                    <th scope="col" className={TH}>Method</th>
                    <th scope="col" className={TH}>Type</th>
                    <th scope="col" className={`${TH} text-right`}>MAE</th>
                    <th scope="col" className={`${TH} text-right`}>RMSE</th>
                  </tr>
                </thead>
                <tbody className="text-foreground">
                  {EVALUATION.map((row) => (
                    <tr key={row.id} className="border-t border-border">
                      <th scope="row" className={`${TD} font-medium`}>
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
                      <td className={`${TD} text-right tabular-nums`}>
                        {row.mae}
                        {Number(row.mae) === bestMae ? (
                          <span className="ml-2 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                            Lowest MAE
                          </span>
                        ) : null}
                      </td>
                      <td className={`${TD} text-right tabular-nums`}>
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
                  forward. The same-season baseline is recorded as a conditional
                  baseline.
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
                  The details of the backtest split, such as dates and the number
                  of test observations, are not reproduced on this page.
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
                  {formatInt(counts.insufficient_history)}) have no baseline
                  at all.
                </li>
              </ul>
            </Card>

            <Callout tone="warning">
              <p>
                <span className="font-semibold text-foreground">
                  Disclaimer recorded in the snapshot metadata:
                </span>{" "}
                {textOrNull(baselineMeta.disclaimer) ?? NOT_AVAILABLE}
              </p>
            </Callout>
          </DocSection>

          {/* 7 ------------------------------------------------------------ */}
          <DocSection
            id="freshness"
            index={7}
            title="Snapshot freshness and reproducibility"
            intro="The dashboard reads generated files. It does not stream live data."
          >
            <FactList
              items={[
                {
                  label: "Snapshot generated",
                  value: formatGeneratedAt(readingsMeta.generated_at),
                },
                {
                  label: "Data kind",
                  value: readingsMeta.data_kind,
                },
                {
                  label: "Schema version",
                  value: String(readingsMeta.schema_version),
                },
                {
                  label: "Revalidation interval",
                  value: `${REVALIDATION_DAYS} days`,
                },
              ]}
            />

            <Callout tone="info">
              <p>
                <span className="font-semibold text-foreground">
                  Not live data.
                </span>{" "}
                Every figure on this dashboard comes from the snapshot
                generated at the time shown above. New field observations do
                not appear until the exporter is run again and the files are
                replaced.
              </p>
            </Callout>

            <Card title="What the 30-day revalidation means" icon={RefreshCw}>
              <p>
                The data loaders cache their parsed results on the server, and
                that cache is configured to revalidate on a{" "}
                {REVALIDATION_DAYS}-day interval. Revalidation re-reads the JSON
                files from <Code>public/data</Code>. It does not run the Python
                exporter and does not fetch anything from a live source.
              </p>
              <p>
                So, until the cache revalidates, a page may continue to show
                the previously cached snapshot even after the files have been
                replaced. The interval is a caching setting, not a data update
                schedule; no update schedule is documented for this dataset.
                The &ldquo;Snapshot generated&rdquo; time above is the reliable
                indicator of how current the data is.
              </p>
            </Card>

            <Card title="Reproducing the snapshots">
              <p>
                Running the Python exporter{" "}
                <Code>scripts/export_frontend_data.py</Code> regenerates both
                files together. Generating them together keeps their shared
                metadata (generation time, method, minimum history, unit,
                district and state) identical, which the pages check before
                rendering.
              </p>
            </Card>
          </DocSection>
        </div>
      </div>
    </div>
  );
}

/** Alias kept local so the icon import list stays alphabetical-agnostic. */
const ShieldIcon: LucideIcon = Scale;