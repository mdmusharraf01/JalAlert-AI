"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  ChartColumn,
  Database,
  Droplets,
  LayoutDashboard,
  Map as MapIcon,
  RadioTower,
  Settings,
  TrendingUp,
  Waves,
  type LucideIcon,
} from "lucide-react";

type NavItem = {
  readonly label: string;
  readonly href: string;
  readonly icon: LucideIcon;
};

type NavGroup = {
  readonly id: string;
  readonly title: string;
  readonly items: readonly NavItem[];
};

const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "workspace",
    title: "WORKSPACE",
    items: [
      { label: "Overview", href: "/", icon: LayoutDashboard },
      { label: "Groundwater", href: "/groundwater", icon: Waves },
      { label: "Analytics", href: "/analytics", icon: ChartColumn },
      { label: "Predictions", href: "/predictions", icon: TrendingUp },
      { label: "Regional Map", href: "/map", icon: MapIcon },
    ],
  },
  {
    id: "data",
    title: "DATA",
    items: [
      { label: "Monitoring Stations", href: "/stations", icon: RadioTower },
      { label: "Data Sources", href: "/sources", icon: Database },
    ],
  },
] as const;

const SETTINGS_ITEM: NavItem = {
  label: "Settings",
  href: "/settings",
  icon: Settings,
};

/** "/" matches only itself; every other item also matches nested routes. */
function isActiveRoute(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

type NavLinkProps = {
  readonly item: NavItem;
  readonly active: boolean;
  readonly reduceMotion: boolean;
};

function NavLink({ item, active, reduceMotion }: NavLinkProps) {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={[
        "relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
        "transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        active
          ? "text-accent"
          : "text-foreground-secondary hover:bg-surface-muted hover:text-foreground",
      ].join(" ")}
    >
      {active ? (
        // Shared layoutId lets the highlight glide between items. Only this
        // one element animates; it is skipped when reduced motion is on.
        <motion.span
          layoutId="sidebar-active-indicator"
          aria-hidden="true"
          className="absolute inset-0 rounded-lg bg-accent-soft"
          transition={
            reduceMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 500, damping: 40 }
          }
        />
      ) : null}
      <Icon
        aria-hidden="true"
        className="relative size-[18px] shrink-0"
        strokeWidth={active ? 2.25 : 2}
      />
      <span className="relative truncate">{item.label}</span>
    </Link>
  );
}

export function AppSidebar() {
  const pathname = usePathname() ?? "";
  const reduceMotion = useReducedMotion() ?? false;

  return (
    <aside
      aria-label="JalAlert sidebar"
      className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-surface"
    >
      {/* Brand */}
      <div className="flex items-center gap-3 px-5 py-5">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
        >
          <Droplets className="size-5" strokeWidth={2} />
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-base font-semibold tracking-tight text-foreground">
            JalAlert
          </p>
          <p className="truncate text-xs text-foreground-muted">
            Groundwater Intelligence
          </p>
        </div>
      </div>

      {/* Navigation (scrolls on short screens, so the footer never overlaps) */}
      <nav
        aria-label="Primary"
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-4"
      >
        {NAV_GROUPS.map((group) => {
          const headingId = `sidebar-group-${group.id}`;
          return (
            <section
              key={group.id}
              aria-labelledby={headingId}
              className="mt-4 first:mt-0"
            >
              <h2
                id={headingId}
                className="px-3 pb-2 text-[11px] font-semibold tracking-[0.08em] text-foreground-muted"
              >
                {group.title}
              </h2>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <li key={item.href}>
                    <NavLink
                      item={item}
                      active={isActiveRoute(pathname, item.href)}
                      reduceMotion={reduceMotion}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="flex flex-col gap-3 border-t border-border px-3 py-4">
        <NavLink
          item={SETTINGS_ITEM}
          active={isActiveRoute(pathname, SETTINGS_ITEM.href)}
          reduceMotion={reduceMotion}
        />

        {/* UI placeholder only: not connected to any backend or health check.
            A neutral dot is used on purpose so it does not imply "healthy". */}
        <div
          role="note"
          className="rounded-lg border border-border bg-surface-muted px-3 py-2.5"
        >
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-foreground-muted"
            />
            <p className="text-xs font-medium text-foreground">
              Monitoring system
            </p>
          </div>
          <p className="mt-1 pl-4 text-[11px] leading-snug text-foreground-muted">
            UI placeholder. Not a verified live status.
          </p>
        </div>
      </div>
    </aside>
  );
}

export default AppSidebar;