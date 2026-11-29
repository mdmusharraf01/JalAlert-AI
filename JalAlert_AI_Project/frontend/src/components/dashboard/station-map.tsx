// src/components/dashboard/station-map.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LocateFixed, MapPinOff } from "lucide-react";
import type { LatLngTuple } from "leaflet";
import "leaflet/dist/leaflet.css";

/* ---------------------------------------------------------------------------
   Public types
   -------------------------------------------------------------------------- */
export interface StationMapPoint {
  /** Exact station identifier; used as-is and never altered. */
  station_id: string;
  /** Display name, or null when the name is unavailable. */
  name: string | null;
  /** Decimal degrees, plotted exactly as supplied. */
  latitude: number;
  /** Decimal degrees, plotted exactly as supplied. */
  longitude: number;
  district: string | null;
  block: string | null;
  village: string | null;
  /** YYYY-MM-DD, or null when no observation exists. */
  latestObservedDate: string | null;
  /** Depth in m bgl (larger = deeper water table), or null when unavailable. */
  latestObservedLevel: number | null;
}

export interface StationMapProps {
  points: readonly StationMapPoint[];
  /** Level unit shown in popups. Defaults to "m bgl". */
  unit?: string;
  className?: string;
}

/* ---------------------------------------------------------------------------
   Helpers
   -------------------------------------------------------------------------- */
type LeafletModule = typeof import("leaflet");

const NOT_AVAILABLE = "Not available";

const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

function textOrNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function formatIsoDate(value: string | null): string | null {
  const text = textOrNull(value);
  if (text === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return text;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return text;
  return `${Number(match[3])} ${MONTHS[month - 1]} ${match[1]}`;
}

function formatLevel(value: number | null, unit: string): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  return `${value.toFixed(2)} ${unit}`;
}

/** A point is plotted only if its coordinates are usable as given; nothing is corrected. */
function hasPlottableCoordinates(point: StationMapPoint): boolean {
  return (
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 &&
    Math.abs(point.longitude) <= 180
  );
}

function appendRow(list: HTMLElement, label: string, value: string | null): void {
  const term = document.createElement("dt");
  term.className = "text-foreground-muted";
  term.textContent = label;

  const description = document.createElement("dd");
  description.className =
    value === null
      ? "m-0 text-foreground-muted"
      : "m-0 break-words font-medium text-foreground";
  description.textContent = value ?? NOT_AVAILABLE;

  list.append(term, description);
}

/** Built with DOM nodes and textContent, so dataset strings are never parsed as HTML. */
function createPopupContent(point: StationMapPoint, unit: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "p-4";

  const title = document.createElement("div");
  title.className = "pr-5 text-sm font-semibold leading-snug text-foreground";
  title.textContent = textOrNull(point.name) ?? "Name not available";

  const id = document.createElement("div");
  id.className = "mt-0.5 break-all text-xs text-foreground-muted";
  id.textContent = `Station ID: ${point.station_id}`;

  const list = document.createElement("dl");
  list.className =
    "mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs";
  appendRow(list, "District", textOrNull(point.district));
  appendRow(list, "Block", textOrNull(point.block));
  appendRow(list, "Village", textOrNull(point.village));
  appendRow(list, "Latest observation", formatIsoDate(point.latestObservedDate));
  appendRow(
    list,
    "Latest observed level",
    formatLevel(point.latestObservedLevel, unit),
  );

  const note = document.createElement("div");
  note.className =
    "mt-3 border-t border-border pt-2 text-[11px] leading-snug text-foreground-muted";
  note.textContent =
    "Recorded location and latest reading only. Larger values mean a deeper water table.";

  root.append(title, id, list, note);
  return root;
}

/* ---------------------------------------------------------------------------
   Leaflet styling scoped to this map (marker, popup, zoom control)
   -------------------------------------------------------------------------- */
const MAP_STYLES = `
.jalalert-map.leaflet-container {
  font: inherit;
  background: var(--color-surface-muted, #f1f5f9);
}
.jalalert-map .jalalert-station-marker {
  fill: var(--color-accent, #0f766e);
  fill-opacity: 0.85;
  stroke: var(--color-surface, #ffffff);
  stroke-width: 2px;
  cursor: pointer;
}
.jalalert-map .jalalert-station-marker:hover {
  fill-opacity: 1;
}
.jalalert-map .leaflet-popup-content-wrapper {
  padding: 0;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 0.75rem;
  background: var(--color-surface, #ffffff);
  color: var(--color-foreground, #0f172a);
  box-shadow: 0 10px 25px -5px rgb(15 23 42 / 0.18);
}
.jalalert-map .leaflet-popup-content {
  margin: 0;
  line-height: 1.4;
}
.jalalert-map .leaflet-popup-tip {
  background: var(--color-surface, #ffffff);
}
.jalalert-map a.leaflet-popup-close-button {
  top: 8px;
  right: 8px;
  color: var(--color-foreground-muted, #64748b);
}
.jalalert-map .leaflet-bar {
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 0.5rem;
  overflow: hidden;
  box-shadow: 0 1px 2px rgb(15 23 42 / 0.08);
}
.jalalert-map .leaflet-bar a {
  color: var(--color-foreground-secondary, #334155);
}
`;

/* ---------------------------------------------------------------------------
   Component
   -------------------------------------------------------------------------- */
export function StationMap({ points, unit, className }: StationMapProps) {
  const levelUnit = textOrNull(unit) ?? "m bgl";

  const plottable = useMemo(
    () => points.filter(hasPlottableCoordinates),
    [points],
  );
  const skippedCount = points.length - plottable.length;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useRef<(() => void) | null>(null);

  // Status is derived from which point set the current map was built for, so the
  // effect only calls setState after async work (never synchronously).
  const [readyFor, setReadyFor] = useState<readonly StationMapPoint[] | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    for: readonly StationMapPoint[];
    message: string;
  } | null>(null);

  const isReady = readyFor === plottable;
  const loadError =
    failure !== null && failure.for === plottable ? failure.message : null;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null || plottable.length === 0) return;

    let cancelled = false;
    let teardown: (() => void) | null = null;

    void (async () => {
      try {
        // Leaflet touches `window` at import time, so it is loaded only in the browser.
        const imported = await import("leaflet");
        if (cancelled) return;
        const L: LeafletModule =
          (imported as LeafletModule & { default?: LeafletModule }).default ??
          imported;

        const map = L.map(container, {
          zoomControl: true,
          attributionControl: true,
          // Avoid hijacking page scroll; wheel zoom turns on while the map has focus.
          scrollWheelZoom: false,
        });

        L.tileLayer(OSM_TILE_URL, {
          attribution: OSM_ATTRIBUTION,
          maxZoom: 19,
        }).addTo(map);

        const latLngs: LatLngTuple[] = [];
        for (const point of plottable) {
          const latLng: LatLngTuple = [point.latitude, point.longitude];
          latLngs.push(latLng);

          L.circleMarker(latLng, {
            radius: 7,
            className: "jalalert-station-marker",
            // Fallbacks only; the class above sets the themed colours.
            color: "#ffffff",
            fillColor: "#0f766e",
            weight: 2,
            fillOpacity: 0.85,
            bubblingMouseEvents: false,
          })
            .bindPopup(() => createPopupContent(point, levelUnit), {
              minWidth: 220,
              maxWidth: 300,
              autoPanPadding: [24, 24],
            })
            .addTo(map);
        }

        const bounds = L.latLngBounds(latLngs);
        const fit = () => {
          map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13 });
        };
        fit();
        fitRef.current = fit;

        const enableWheelZoom = () => {
          map.scrollWheelZoom.enable();
        };
        const disableWheelZoom = () => {
          map.scrollWheelZoom.disable();
        };
        map.on("focus", enableWheelZoom);
        map.on("blur", disableWheelZoom);

        // Keep tiles correct when the layout changes (sidebar toggle, breakpoints).
        const observer = new ResizeObserver(() => {
          map.invalidateSize();
        });
        observer.observe(container);

        teardown = () => {
          observer.disconnect();
          map.off("focus", enableWheelZoom);
          map.off("blur", disableWheelZoom);
          map.remove();
          fitRef.current = null;
        };

        setReadyFor(plottable);
      } catch (error) {
        if (cancelled) return;
        setFailure({
          for: plottable,
          message:
            error instanceof Error ? error.message : "Unknown error while loading the map.",
        });
      }
    })();

    return () => {
      cancelled = true;
      teardown?.();
    };
  }, [plottable, levelUnit]);

  if (plottable.length === 0) {
    return (
      <div
        className={[
          "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-muted px-6 py-16 text-center",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <MapPinOff
          aria-hidden="true"
          className="size-6 text-foreground-muted"
        />
        <p className="text-sm font-medium text-foreground">
          No station locations to show
        </p>
        <p className="max-w-md text-sm text-foreground-secondary">
          {points.length === 0
            ? "No station location records are available."
            : `${points.length.toLocaleString("en-US")} station record(s) were supplied, but none has usable coordinates, so nothing can be plotted.`}
        </p>
      </div>
    );
  }

  return (
    <div className={["flex flex-col gap-3", className].filter(Boolean).join(" ")}>
      <style>{MAP_STYLES}</style>

      <div className="relative isolate overflow-hidden rounded-xl border border-border bg-surface-muted shadow-sm">
        <div
          ref={containerRef}
          role="region"
          aria-label="Map of monitoring station locations"
          className="jalalert-map h-[22rem] w-full sm:h-[28rem] lg:h-[34rem]"
        />

        {isReady ? (
          <>
            <button
              type="button"
              onClick={() => fitRef.current?.()}
              className="absolute right-3 top-3 z-[1100] inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-foreground-secondary shadow-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <LocateFixed aria-hidden="true" className="size-3.5" />
              Fit to stations
            </button>

            <p className="pointer-events-none absolute bottom-3 left-3 z-[1100] rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-foreground-secondary shadow-sm">
              {plottable.length.toLocaleString("en-US")} station
              {plottable.length === 1 ? "" : "s"} plotted
            </p>
          </>
        ) : null}

        {!isReady && loadError === null ? (
          <div
            role="status"
            className="absolute inset-0 z-[1200] flex flex-col items-center justify-center gap-3 bg-surface-muted"
          >
            <span
              aria-hidden="true"
              className="size-6 animate-spin rounded-full border-2 border-border border-t-accent"
            />
            <p className="text-sm text-foreground-secondary">Loading map…</p>
          </div>
        ) : null}

        {loadError !== null ? (
          <div
            role="alert"
            className="absolute inset-0 z-[1200] flex flex-col items-center justify-center gap-2 bg-surface-muted px-6 text-center"
          >
            <MapPinOff
              aria-hidden="true"
              className="size-6 text-foreground-muted"
            />
            <p className="text-sm font-medium text-foreground">
              The map could not be loaded
            </p>
            <p className="max-w-md text-xs text-foreground-secondary">
              {loadError}
            </p>
          </div>
        ) : null}
      </div>

      <p className="text-xs leading-relaxed text-foreground-muted">
        Each circle marks the recorded location of one monitoring station. All
        markers share one style: colour does not encode groundwater level,
        shortage or risk. This is a station-location map, not a shortage-risk
        map. Levels are in {levelUnit}; larger values mean a deeper water table.
        {skippedCount > 0
          ? ` ${skippedCount.toLocaleString("en-US")} station record(s) with missing or out-of-range coordinates are not plotted.`
          : ""}
      </p>
    </div>
  );
}