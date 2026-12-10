"use client";

import { useId, useMemo, useState } from "react";
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { GroundwaterReading } from "../../lib/types/groundwater";

/** Only the fields the chart needs, so the server passes a small serializable payload. */
export type ChartReading = Pick<
  GroundwaterReading,
  "station_id" | "Station" | "record_date" | "groundwater_level_m_bgl"
>;

interface GroundwaterSeriesChartProps {
  readings: readonly ChartReading[];
  /** From metadata.groundwater_level_unit, e.g. "m bgl". */
  unit: string;
}

interface Point {
  /** Milliseconds since epoch (UTC midnight of record_date). A numeric x-axis keeps real spacing. */
  t: number;
  depth: number;
  date: string;
  stationId: string;
  station: string;
}

interface StationSeries {
  stationId: string;
  name: string;
  points: Point[]; // sorted by date ascending
}

const MARKER_COLOR = "var(--accent, #147d72)";
const GRID_COLOR = "var(--border)";
const AXIS_COLOR = "var(--foreground-muted)";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function isPoint(value: unknown): value is Point {
  if (typeof value !== "object" || value === null) return false;
  return "t" in value && "depth" in value && "date" in value && "station" in value && "stationId" in value;
}

/**
 * Display label for a station in the dropdown.
 * In this dataset the station_id already begins with the station name and
 * carries the coordinates (for example "Afzalpur1 (17.2, 76.3583)"), so
 * repeating the name in front of it would show the name twice. When the id
 * does not start with the name, both are shown as before. This affects the
 * label only; the option value and key remain the station_id.
 */
function stationLabel(series: StationSeries): string {
  return series.stationId.startsWith(series.name)
    ? series.stationId
    : `${series.name} (${series.stationId})`;
}

/**
 * Pads the observed range by ~8% so every observation stays inside the axis.
 * The lower bound is NOT forced to zero; it follows the data. Bounds are rounded
 * outward to 0.1 so rounding can never clip an observation.
 */
function paddedDomain(min: number, max: number): [number, number] {
  const span = max - min;
  const pad = span > 0 ? span * 0.08 : Math.max(0.5, Math.abs(max) * 0.05);
  return [Math.floor((min - pad) * 10) / 10, Math.ceil((max + pad) * 10) / 10];
}

function buildSeries(readings: readonly ChartReading[]): StationSeries[] {
  const byStation = new Map<string, StationSeries>();
  for (const r of readings) {
    let series = byStation.get(r.station_id);
    if (!series) {
      series = { stationId: r.station_id, name: r.Station, points: [] };
      byStation.set(r.station_id, series);
    }
    series.points.push({
      t: Date.parse(`${r.record_date}T00:00:00Z`),
      depth: r.groundwater_level_m_bgl,
      date: r.record_date,
      stationId: r.station_id,
      station: r.Station,
    });
  }
  const all = [...byStation.values()];
  for (const s of all) s.points.sort((a, b) => a.t - b.t);
  // Most observations first; station_id breaks ties deterministically.
  all.sort((a, b) => b.points.length - a.points.length || a.stationId.localeCompare(b.stationId));
  return all;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: unknown }>;
  unit: string;
}

function ChartTooltip({ active, payload, unit }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  if (!isPoint(point)) return null;
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs shadow-md">
      <p className="font-semibold text-[var(--foreground)]">{point.station}</p>
      <p className="text-[var(--foreground-muted)]">Station ID: {point.stationId}</p>
      <p className="mt-1 text-[var(--foreground)]">Observed on {point.date}</p>
      <p className="text-[var(--foreground)]">
        Depth: <span className="font-semibold">{point.depth.toFixed(2)}</span> {unit}
      </p>
    </div>
  );
}

export function GroundwaterSeriesChart({ readings, unit }: GroundwaterSeriesChartProps) {
  const selectId = useId();
  const series = useMemo(() => buildSeries(readings), [readings]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [joinPoints, setJoinPoints] = useState(false); // markers only by default

  if (series.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-[var(--border)] p-6 text-sm text-[var(--foreground-muted)]">
        No historical readings are available to plot.
      </p>
    );
  }

  const active = series.find((s) => s.stationId === selectedId) ?? series[0];
  const points = active.points;

  const times = points.map((p) => p.t);
  const depths = points.map((p) => p.depth);
  const tMin = Math.min(...times);
  const tMax = Math.max(...times);
  const tPad = tMin === tMax ? 15 * DAY_MS : Math.round((tMax - tMin) * 0.03);
  const xMin = tMin - tPad;
  const xMax = tMax + tPad;
  const ticks = Array.from({ length: 5 }, (_, i) => Math.round(xMin + ((xMax - xMin) * i) / 4));

  const dMin = Math.min(...depths);
  const dMax = Math.max(...depths);
  const [yMin, yMax] = paddedDomain(dMin, dMax);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <label htmlFor={selectId} className="block text-xs font-medium text-[var(--foreground-muted)]">
            Station
          </label>
          <select
            id={selectId}
            value={active.stationId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="mt-1 max-w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)]"
          >
            {series.map((s) => (
              <option key={s.stationId} value={s.stationId}>
                {stationLabel(s)} · {s.points.length} reading{s.points.length === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-xs text-[var(--foreground-muted)]">
          <input
            type="checkbox"
            checked={joinPoints}
            onChange={(e) => setJoinPoints(e.target.checked)}
            className="accent-[var(--accent)]"
          />
          Connect consecutive observations (visual aid only)
        </label>
      </div>

      <div
        role="img"
        aria-label={`Historical groundwater depth in ${unit} for station ${active.name}, ${points.length} observations`}
        className="h-72 w-full"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
            <CartesianGrid stroke={GRID_COLOR} strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="t"
              name="Date"
              domain={[xMin, xMax]}
              ticks={ticks}
              tickFormatter={(value: number) => formatDate(value)}
              stroke={AXIS_COLOR}
              tick={{ fontSize: 11 }}
            />
            <YAxis
              type="number"
              dataKey="depth"
              name="Depth"
              domain={[yMin, yMax]}
              allowDecimals
              tickFormatter={(value: number) => value.toFixed(1)}
              stroke={AXIS_COLOR}
              tick={{ fontSize: 11 }}
              width={56}
              label={{
                value: `Groundwater depth (${unit})`,
                angle: -90,
                position: "insideLeft",
                style: { textAnchor: "middle", fontSize: 11, fill: AXIS_COLOR },
              }}
            />
            <Tooltip
              cursor={{ strokeDasharray: "3 3" }}
              content={(props) => (
                <ChartTooltip active={props.active} payload={props.payload} unit={unit} />
              )}
            />
            <Scatter
              name="Observed depth"
              data={points}
              fill={MARKER_COLOR}
              line={joinPoints ? { stroke: MARKER_COLOR, strokeWidth: 1.25 } : false}
              lineType="joint"
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>

      <div className="space-y-1 text-xs text-[var(--foreground-muted)]">
        <p>
          {points.length} observation{points.length === 1 ? "" : "s"} · {points[0].date} to{" "}
          {points[points.length - 1].date} · range {dMin.toFixed(2)}–{dMax.toFixed(2)} {unit}
        </p>
        <p>
          Each marker is one recorded observation at its actual date, and horizontal spacing reflects
          real elapsed time. Nothing is estimated between observations. Larger {unit} values mean a
          deeper water table. The optional connecting line only links consecutive observations; it is
          not a continuous or interpolated trend.
        </p>
      </div>
    </div>
  );
}