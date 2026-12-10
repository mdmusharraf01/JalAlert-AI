"use client";

import type { ReactNode } from "react";
import { useId } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Search } from "lucide-react";

type RouteConfig = {
  readonly href: string;
  readonly title: string;
};

/** Keep in sync with the sidebar's paths. */
const ROUTES: readonly RouteConfig[] = [
  { href: "/", title: "Overview" },
  { href: "/groundwater", title: "Groundwater" },
  { href: "/analytics", title: "Analytics" },
  { href: "/predictions", title: "Predictions" },
  { href: "/map", title: "Regional Map" },
  { href: "/stations", title: "Monitoring Stations" },
  { href: "/sources", title: "Data Sources" },
  { href: "/settings", title: "Settings" },
] as const;

const PRODUCT_NAME = "JalAlert";

type ResolvedRoute = {
  /** Nearest matching route, or null when nothing in ROUTES matches. */
  readonly route: RouteConfig | null;
  /** True when the pathname is the route itself rather than a nested path. */
  readonly exact: boolean;
};

/** Drop a trailing slash (except for "/") so "/map/" matches "/map". */
function normalizePathname(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
}

/**
 * Nearest-parent match: the longest route href that equals the pathname or is
 * a parent segment of it. "/" matches only "/" itself, and the "/" boundary
 * keeps "/map" from matching "/mapping".
 */
function resolveRoute(rawPathname: string): ResolvedRoute {
  const pathname = normalizePathname(rawPathname);
  let best: RouteConfig | null = null;

  for (const route of ROUTES) {
    const matches =
      route.href === "/"
        ? pathname === "/"
        : pathname === route.href || pathname.startsWith(`${route.href}/`);
    if (matches && (best === null || route.href.length > best.href.length)) {
      best = route;
    }
  }

  return { route: best, exact: best !== null && best.href === pathname };
}

export type AppTopbarProps = {
  /** Extra classes for the <header>, for example to control sticky behaviour. */
  readonly className?: string;
  /** Optional leading slot, e.g. a mobile menu button supplied by the shell. */
  readonly leading?: ReactNode;
};

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const CRUMB_LINK = `rounded-sm transition-colors hover:text-foreground ${FOCUS_RING}`;

export function AppTopbar({ className, leading }: AppTopbarProps) {
  const pathname = usePathname() ?? "";
  const searchId = useId();
  const { route, exact } = resolveRoute(pathname);
  const title = route?.title ?? PRODUCT_NAME;

  return (
    <header
      className={[
        "flex h-[70px] w-full shrink-0 items-center gap-4 border-b border-border bg-surface px-4 sm:px-6 lg:px-8",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {leading ? <div className="shrink-0">{leading}</div> : null}

      {/* Page title and breadcrumb */}
      <div className="min-w-0 flex-1">
        <nav aria-label="Breadcrumb">
          <ol className="flex items-center gap-1.5 text-xs font-medium text-foreground-muted">
            <li className="shrink-0">
              {route === null ? (
                <span aria-current="page" className="text-foreground-secondary">
                  {PRODUCT_NAME}
                </span>
              ) : (
                <Link href="/" className={CRUMB_LINK}>
                  {PRODUCT_NAME}
                </Link>
              )}
            </li>
            {route !== null ? (
              <>
                <li aria-hidden="true" className="shrink-0">
                  <ChevronRight
                    className="size-3.5 text-border-strong"
                    strokeWidth={2}
                  />
                </li>
                <li className="min-w-0">
                  {exact ? (
                    <span
                      aria-current="page"
                      className="block truncate text-foreground-secondary"
                    >
                      {route.title}
                    </span>
                  ) : (
                    // Nested route: the parent is a link back up the tree.
                    <Link
                      href={route.href}
                      className={`block truncate ${CRUMB_LINK}`}
                    >
                      {route.title}
                    </Link>
                  )}
                </li>
              </>
            ) : null}
          </ol>
        </nav>
        <h1 className="mt-0.5 truncate text-lg font-semibold leading-tight tracking-tight text-foreground sm:text-xl">
          {title}
        </h1>
      </div>

      {/* Search: visual only. Disabled, so it neither accepts input nor
          pretends to work. Hidden below md rather than shown as a dead icon.
          A dashed border marks it as inactive, matching the sidebar's
          placeholder card. */}
      <div className="hidden shrink-0 md:block">
        <label htmlFor={searchId} className="sr-only">
          Search (not available yet)
        </label>
        <div className="relative w-64 lg:w-72">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-foreground-muted"
            strokeWidth={1.75}
          />
          <input
            id={searchId}
            type="search"
            disabled
            placeholder="Search coming soon"
            className="h-10 w-full rounded-lg border border-dashed border-border-strong bg-surface-muted pl-9 pr-3 text-sm text-foreground placeholder:text-foreground-muted disabled:cursor-not-allowed"
          />
        </div>
      </div>

      {/* Divider between the tools area and the workspace identity. */}
      <div
        aria-hidden="true"
        className="hidden h-6 w-px shrink-0 bg-border-strong md:block"
      />

      {/* Workspace identity: static display only, with no menu or
          interaction. */}
      <div className="flex shrink-0 items-center gap-2.5 rounded-full border border-border bg-surface py-1 pl-1 pr-1 sm:pr-3.5">
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold tracking-wide text-accent ring-1 ring-inset ring-accent/20"
        >
          MA
        </span>
        <span className="sr-only text-sm font-medium text-foreground sm:not-sr-only">
          Workspace
        </span>
      </div>
    </header>
  );
}

export default AppTopbar;