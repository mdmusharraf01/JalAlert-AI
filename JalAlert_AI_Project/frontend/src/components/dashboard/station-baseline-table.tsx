import type { GroundwaterReading, StationBaseline } from "../../lib/types/groundwater";

interface StationBaselineTableProps {
  stations: readonly StationBaseline[];
  /** Used only to look up display names by exact station_id. */
  readings: readonly Pick<GroundwaterReading, "station_id" | "Station">[];
  /** metadata.groundwater_level_unit */
  unit: string;
  /** metadata.forecast_method, shown verbatim */
  forecastMethod: string;
  /** metadata.disclaimer, shown verbatim */
  disclaimer: string;
}

const NOT_AVAILABLE = "Not available";

function fmt(value: number | null, digits = 2): string {
  return value === null ? NOT_AVAILABLE : value.toFixed(digits);
}

function statusLabel(status: StationBaseline["status"]): string {
  return status === "ok" ? "Baseline available" : "Insufficient history";
}

export function StationBaselineTable({
  stations,
  readings,
  unit,
  forecastMethod,
  disclaimer,
}: StationBaselineTableProps) {
  const names = new Map<string, string>();
  for (const r of readings) {
    if (!names.has(r.station_id)) names.set(r.station_id, r.Station);
  }

  const rows = stations
    .map((s) => ({ ...s, name: names.get(s.station_id) ?? null }))
    .sort(
      (a, b) =>
        (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || a.station_id.localeCompare(b.station_id),
    );

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-[var(--border)] p-6 text-sm text-[var(--foreground-muted)]">
        No station baseline records are available.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-[var(--foreground-muted)]">
        Baseline estimate method: <span className="font-medium text-[var(--foreground)]">{forecastMethod}</span>.
        These are historical-mean baseline estimates, not validated machine-learning forecasts or
        water-shortage predictions. {disclaimer}
      </p>

      <div className="max-h-[28rem] overflow-auto rounded-lg border border-[var(--border)]">
        <table className="w-full min-w-[56rem] border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-[var(--surface)] text-[var(--foreground-muted)]">
            <tr>
              <th className="px-3 py-2 font-medium">Station</th>
              <th className="px-3 py-2 font-medium">Station ID</th>
              <th className="px-3 py-2 font-medium">Latest observation</th>
              <th className="px-3 py-2 text-right font-medium">Latest observed level ({unit})</th>
              <th className="px-3 py-2 text-right font-medium">Baseline estimate ({unit})</th>
              <th className="px-3 py-2 text-right font-medium">Historical std (m)</th>
              <th className="px-3 py-2 text-right font-medium">Observations</th>
              <th className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="text-[var(--foreground)]">
            {rows.map((row) => (
              <tr key={row.station_id} className="border-t border-[var(--border)]">
                <td className="px-3 py-2">{row.name ?? "Name not in readings"}</td>
                <td className="px-3 py-2 text-[var(--foreground-muted)]">{row.station_id}</td>
                <td className="px-3 py-2">{row.latest_observed_date ?? NOT_AVAILABLE}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(row.latest_observed_level_m_bgl)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(row.predicted_level_m_bgl)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmt(row.history_std_m)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{row.observation_count}</td>
                <td className="px-3 py-2">{statusLabel(row.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-[var(--foreground-muted)]">
        Depths are in {unit}: larger values mean a deeper water table. &ldquo;{NOT_AVAILABLE}&rdquo; means
        the value is null in the generated snapshot and was not estimated here.
      </p>
    </div>
  );
}
