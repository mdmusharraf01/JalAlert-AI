// src/app/settings/page.tsx
import { Suspense } from "react";
import type { ReactNode } from "react";
import {
  CalendarRange,
  CircleAlert,
  Clock,
  Database,
  FileJson,
  Info,
  RefreshCw,
  Ruler,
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
  GroundwaterSummary,
} from "../../lib/types/groundwater";

/* ---------------------------------------------------------------------------
   Facts read directly from src/lib/data/groundwater.ts
   -------------------------------------------------------------------------- */
const READINGS_FILE = "groundwater-readings.json";
const BASELINES_FILE = "station-baselines.json";
const SNAPSHOT_DIRECTORY = "public/data";
const CACHE_PROFILE = "max";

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

function textOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value.trim() === "" ? null : value;
}

/** Renders a muted "Not available" for null or blank values. */
function orNotAvailable(value: string | null | undefined): ReactNode {
  const text = textOrNull(value);
  return text === null ? (
    <span className="text-foreground-muted">{NOT_AVAILABLE}</span>
  ) : (
    text
  );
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

function Code({ children }: { readonly children: ReactNode }) {
  return (
    <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.8125rem] text-foreground">
      {children}
    </code>
  );
}

function Callout({
  tone,
  title,
  children,
}: {
  readonly tone: "info" | "warning";
  readonly title: string;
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
      <div className="min-w-0 text-sm leading-relaxed text-foreground-secondary">
        <p className="font-semibold text-foreground">{title}</p>
        <div className="mt-1 flex flex-col gap-2">{children}</div>
      </div>
    </div>
  );
}

type FactItem = {
  readonly label: string;
  readonly value: ReactNode;
};

function FactList({ items }: { readonly items: readonly FactItem[] }) {
  return (
    <dl className="divide-y divide-border">
      {items.map((item) => (
        <div
          key={item.label}
          className="grid grid-cols-1 gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4"
        >
          <dt className="text-sm font-medium text-foreground-secondary">
            {item.label}
          </dt>
          <dd className="min-w-0 break-words text-sm text-foreground">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------------------------------------------------------------------------
   Page sections
   -------------------------------------------------------------------------- */
function PageIntro() {
  return (
    <header className="max-w-3xl">
      <h2 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
        Settings
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-foreground-secondary sm:text-base">
        The configuration this dashboard is currently running with: the dataset
        it reads, the snapshot it was generated from, and how the baseline
        estimates are defined. This page is read-only.
      </p>
    </header>
  );
}

type OverviewMetricsProps = {
  readonly area: string;
  readonly unit: string;
  readonly minHistory: number;
  readonly generatedAt: string | null;
};

function ConfigMetrics({
  area,
  unit,
  minHistory,
  generatedAt,
}: OverviewMetricsProps) {
  return (
    <section aria-labelledby="config-metrics-heading">
      <h3 id="config-metrics-heading" className="sr-only">
        Configuration at a glance
      </h3>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Dataset area"
          value={area}
          note="District and state in the snapshot"
          icon={Database}
          compact
        />
        <MetricCard
          label="Groundwater level unit"
          value={unit}
          note="Larger values mean a deeper water table"
          icon={Ruler}
          compact
        />
        <MetricCard
          label="Minimum history"
          value={`${formatInt(minHistory)} observations`}
          note="Needed for a baseline estimate"
          icon={Sigma}
          compact
        />
        <MetricCard
          label="Snapshot generated"
          value={formatGeneratedAt(generatedAt)}
          note="Not live data"
          icon={Clock}
          compact
        />
      </dl>
    </section>
  );
}

function Notices({ forecastMethod }: { readonly forecastMethod: string }) {
  return (
    <section
      aria-labelledby="notices-heading"
      className="grid grid-cols-1 gap-4 lg:grid-cols-2"
    >
      <h3 id="notices-heading" className="sr-only">
        Important notices
      </h3>

      <Callout tone="info" title="Generated snapshots, not live data">
        <p>
          This dashboard does not read live groundwater data. Every figure comes
          from two JSON snapshots generated ahead of time by a Python exporter.
          New field observations do not appear until the snapshots are
          regenerated and replaced.
        </p>
      </Callout>

      <Callout
        tone="warning"
        title="Baseline estimates are not validated forecasts"
      >
        <p>
          Station estimates use the method{" "}
          <span className="font-medium text-foreground">{forecastMethod}</span>:
          the historical mean of a station&apos;s earlier readings. They are
          not validated future forecasts, and they are not water-shortage or
          risk predictions.
        </p>
      </Callout>
    </section>
  );
}

const TH = "whitespace-nowrap px-3 py-2.5 font-medium";
const TD = "px-3 py-2.5 align-top";

type SnapshotRow = {
  readonly file: string;
  readonly metadata: GroundwaterMetadata;
};

function SnapshotTable({ rows }: { readonly rows: readonly SnapshotRow[] }) {
  return (
    <div
      role="region"
      aria-label="Snapshot files table; scrolls horizontally on small screens"
      tabIndex={0}
      className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <table className="w-full min-w-[40rem] border-collapse text-left text-xs">
        <caption className="...">
  Data sources used by the dashboard, with their dataset identifier,
  schema version, data kind and generation time when available.
</caption>
        <thead className="bg-surface-muted text-foreground-secondary">
          <tr>
            <th scope="col" className={TH}>Source</th>
            <th scope="col" className={TH}>Dataset</th>
            <th scope="col" className={`${TH} text-right`}>Schema version</th>
            <th scope="col" className={TH}>Data kind</th>
            <th scope="col" className={TH}>Generated</th>
          </tr>
        </thead>
        <tbody className="text-foreground">
          {rows.map((row) => (
            <tr key={row.file} className="border-t border-border">
              <th scope="row" className={`${TD} whitespace-nowrap font-mono font-medium`}>
                {row.file}
              </th>
              <td className={TD}>{orNotAvailable(row.metadata.dataset)}</td>
              <td className={`${TD} text-right tabular-nums`}>
                {String(row.metadata.schema_version)}
              </td>
              <td className={TD}>{orNotAvailable(row.metadata.data_kind)}</td>
              <td className={`${TD} whitespace-nowrap`}>
                {formatGeneratedAt(row.metadata.generated_at)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Loading fallback (static: no data access)
   -------------------------------------------------------------------------- */
const SKELETON_BLOCK =
  "animate-pulse rounded bg-surface-muted motion-reduce:animate-none";

function SkeletonMetricCard() {
  return (
    <div className="flex flex-col rounded-xl border border-border bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div className={`${SKELETON_BLOCK} h-4 w-28`} />
        <div className={`${SKELETON_BLOCK} size-4 shrink-0`} />
      </div>
      <div className={`${SKELETON_BLOCK} mt-3 h-6 w-3/4`} />
      <div className={`${SKELETON_BLOCK} mt-2 h-3 w-2/3`} />
    </div>
  );
}

function SkeletonCallout() {
  return (
    <div className="flex gap-3 rounded-lg border border-border bg-surface-muted p-3.5">
      <div
        className={`${SKELETON_BLOCK} mt-0.5 size-4 shrink-0 bg-border`}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className={`${SKELETON_BLOCK} h-4 w-1/2 bg-border`} />
        <div className={`${SKELETON_BLOCK} h-3 w-full bg-border`} />
        <div className={`${SKELETON_BLOCK} h-3 w-5/6 bg-border`} />
      </div>
    </div>
  );
}

function SkeletonPanel({ rows = 4 }: { readonly rows?: number }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-5 shadow-sm sm:p-6">
      <div className="flex items-start gap-3">
        <div className={`${SKELETON_BLOCK} mt-0.5 size-9 shrink-0 rounded-lg`} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className={`${SKELETON_BLOCK} h-4 w-40`} />
          <div className={`${SKELETON_BLOCK} h-3 w-64 max-w-full`} />
        </div>
      </div>

      <div className="mt-5 divide-y divide-border">
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className="grid grid-cols-1 gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4"
          >
            <div className={`${SKELETON_BLOCK} h-4 w-32`} />
            <div className={`${SKELETON_BLOCK} h-4 w-full max-w-sm`} />
          </div>
        ))}
      </div>
    </div>
  );
}

function SettingsFallback() {
  return (
    <div
      className="flex flex-col gap-6 lg:gap-8"
      aria-busy="true"
    >
      <p role="status" className="sr-only">
        Loading settings…
      </p>

      <PageIntro />

      <div
        aria-hidden="true"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <SkeletonMetricCard />
        <SkeletonMetricCard />
        <SkeletonMetricCard />
        <SkeletonMetricCard />
      </div>

      <div
        aria-hidden="true"
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      >
        <SkeletonCallout />
        <SkeletonCallout />
      </div>

      <div
        aria-hidden="true"
        className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8"
      >
        <SkeletonPanel rows={9} />
        <SkeletonPanel rows={4} />
      </div>

      <div aria-hidden="true">
        <SkeletonPanel rows={2} />
      </div>
      <div aria-hidden="true">
        <SkeletonPanel rows={3} />
      </div>
      <div aria-hidden="true">
        <SkeletonPanel rows={3} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page content (async data access lives here, behind Suspense)
   -------------------------------------------------------------------------- */
async function SettingsContent() {
  const [readingsPayload, baselinesPayload, summary] = await Promise.all([
    getGroundwaterReadings(),
    getStationBaselines(),
    getGroundwaterSummary(),
  ]);

  const readingsMeta = readingsPayload.metadata;
  const baselineMeta = baselinesPayload.metadata;

  assertConsistentMetadata(readingsMeta, baselineMeta);

  const counts = summary.baseline_status_counts;
  const area = `${readingsMeta.district}, ${readingsMeta.state}`;

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageIntro />

      <ConfigMetrics
        area={area}
        unit={readingsMeta.groundwater_level_unit}
        minHistory={baselineMeta.min_history}
        generatedAt={readingsMeta.generated_at}
      />

      <Notices forecastMethod={baselineMeta.forecast_method} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
        <Panel
          id="dataset-config"
          title="Dataset"
          description="What the loaded snapshot contains."
          icon={Database}
        >
          <FactList
            items={[
              { label: "Area", value: `${readingsMeta.district} district, ${readingsMeta.state}` },
              {
                label: "Groundwater level unit",
                value: `${readingsMeta.groundwater_level_unit}. Larger values mean a deeper water table.`,
              },
              { label: "Date range", value: formatPeriod(summary.date_range) },
              { label: "Date range basis", value: orNotAvailable(summary.date_range.basis) },
              { label: "Total records", value: formatInt(summary.total_records) },
              {
                label: "Valid observations",
                value: formatInt(summary.valid_observations),
              },
              {
                label: "Unavailable observations",
                value: formatInt(summary.unavailable_observations),
              },
              {
                label: "Monitoring stations",
                value: formatInt(summary.unique_stations),
              },
              { label: "Data source", value: orNotAvailable(readingsMeta.source) },
            ]}
          />
        </Panel>

        <Panel
          id="baseline-config"
          title="Baseline estimates"
          description="How station estimates are defined in this snapshot."
          icon={Sigma}
        >
          <div className="flex flex-col gap-4">
            <FactList
              items={[
                { label: "Method", value: orNotAvailable(baselineMeta.forecast_method) },
                {
                  label: "Minimum history",
                  value: `${formatInt(baselineMeta.min_history)} valid observations`,
                },
                {
                  label: "Baseline available",
                  value: `${formatInt(counts.ok)} stations (status ok)`,
                },
                {
                  label: "Insufficient history",
                  value: `${formatInt(counts.insufficient_history)} stations (no estimate)`,
                },
              ]}
            />

            <Callout tone="warning" title="Disclaimer in the snapshot metadata">
              <p>{orNotAvailable(baselineMeta.disclaimer)}</p>
            </Callout>
          </div>
        </Panel>
      </div>

      <Panel
        id="snapshot-files"
        title="Snapshot files"
        description="The two generated files the dashboard reads, and their own metadata."
        icon={FileJson}
      >
        <div className="flex flex-col gap-4">
          <SnapshotTable
            rows={[
              { file: READINGS_FILE, metadata: readingsMeta },
              { file: BASELINES_FILE, metadata: baselineMeta },
            ]}
          />
          <p className="max-w-3xl text-xs leading-relaxed text-foreground-muted">
            Both files are loaded from <Code>{SNAPSHOT_DIRECTORY}</Code>. Before
            this page renders, their shared metadata (generation time, method,
            minimum history, unit, district and state) is compared, and the page
            fails with an error if the two files disagree.
          </p>
        </div>
      </Panel>

      <Panel
        id="loading-caching"
        title="Data loading and caching"
        description="How the snapshots reach the pages, as implemented in the data loader."
        icon={RefreshCw}
      >
        <div className="flex flex-col gap-4">
          <FactList
            items={[
              {
                label: "Where data is read",
                value: (
                  <>
                    On the server only, by <Code>src/lib/data/groundwater.ts</Code>
                    . The module is marked server-only.
                  </>
                ),
              },
              {
                label: "Validation",
                value:
                  "Each file is validated on load: required fields and types, dates, coordinate ranges, unique station IDs, and record counts against the snapshot summary.",
              },
              {
                label: "Caching",
                value: (
                  <>
                    <Code>getGroundwaterReadings()</Code> and{" "}
                    <Code>getStationBaselines()</Code> use the Next.js{" "}
                    <Code>&quot;use cache&quot;</Code> directive with the{" "}
                    <Code>{CACHE_PROFILE}</Code> cache profile.{" "}
                    <Code>getGroundwaterSummary()</Code> reads the summary from
                    the cached readings result.
                  </>
                ),
              },
            ]}
          />

          <p className="max-w-3xl text-xs leading-relaxed text-foreground-muted">
            Caching only affects how long a parsed copy of the files is reused
            on the server; it does not fetch new data. The exact revalidation
            interval is set by the <Code>{CACHE_PROFILE}</Code> profile in the
            Next.js configuration and is not shown here because it cannot be
            read from the data loader.
          </p>
        </div>
      </Panel>

      <Panel
        id="about-page"
        title="About this page"
        description="What this page does and does not provide."
        icon={CalendarRange}
      >
        <ul className="max-w-3xl list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-foreground-secondary">
          <li>
            It displays configuration read from the loaded snapshots. There are
            no editable settings, toggles, accounts or integrations.
          </li>
          <li>
            Changing the dataset, method or minimum history means regenerating
            the snapshots with the Python exporter; they cannot be changed from
            the browser.
          </li>
          <li>
            An application version is not shown because it is not exposed to the
            page by the data loaders.
          </li>
        </ul>
      </Panel>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsFallback />}>
      <SettingsContent />
    </Suspense>
  );
}