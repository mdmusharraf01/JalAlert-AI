"use client";

import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { usePathname } from "next/navigation";
import { LayoutGroup } from "framer-motion";
import { Menu, X } from "lucide-react";

import AppSidebar from "@/components/layout/app-sidebar";
import AppTopbar from "@/components/layout/app-topbar";

export type AppShellProps = {
  readonly children: ReactNode;
};

const MAIN_ID = "main-content";
const DRAWER_ID = "mobile-navigation";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Tabbable descendants of `container`, in DOM order, skipping hidden ones. */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      !element.hasAttribute("disabled") &&
      element.getAttribute("aria-hidden") !== "true" &&
      element.getClientRects().length > 0 &&
      window.getComputedStyle(element).visibility !== "hidden",
  );
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() ?? "";
  const [open, setOpen] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  // Close the drawer whenever the route changes (link click, back/forward).
  // Adjusting state while rendering is the React-recommended alternative to
  // an effect for this.
  const [previousPathname, setPreviousPathname] = useState(pathname);
  if (pathname !== previousPathname) {
    setPreviousPathname(pathname);
    setOpen(false);
  }

  // While open: Escape closes, Tab is trapped inside the dialog, the page
  // behind cannot scroll, and the drawer
  // closes if the viewport grows to the desktop layout (where the sidebar is
  // already visible). Everything here runs in the browser only.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = dialogRef.current;
      if (dialog === null) return;

      const focusable = getFocusableElements(dialog);
      if (focusable.length === 0) {
        // Nothing to tab to: keep focus on the dialog itself.
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!(active instanceof Node) || !dialog.contains(active)) {
        // Focus is somewhere outside the dialog: bring it back in.
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
      // Otherwise the browser's normal Tab order applies inside the dialog.
    };
    window.addEventListener("keydown", onKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // 64rem is Tailwind's lg breakpoint.
    const desktopQuery = window.matchMedia("(min-width: 64rem)");
    const onViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches) setOpen(false);
    };
    desktopQuery.addEventListener("change", onViewportChange);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      desktopQuery.removeEventListener("change", onViewportChange);
    };
  }, [open]);

  // Focus management: move focus into the drawer when it opens, and hand it
  // back to the menu button when it closes so it never stays in hidden
  // navigation.
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      closeButtonRef.current?.focus({ preventScroll: true });
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      menuButtonRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  // Any click on a navigation link inside the drawer closes it, including a
  // link to the page the user is already on (which changes no pathname).
  function handleDrawerClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target;
    if (target instanceof Element && target.closest("a[href]")) {
      setOpen(false);
    }
  }

  const menuButton = (
    <button
      ref={menuButtonRef}
      type="button"
      aria-label="Open navigation menu"
      aria-expanded={open}
      aria-controls={open ? DRAWER_ID : undefined}
      onClick={() => setOpen(true)}
      className={`inline-flex size-10 items-center justify-center rounded-lg border border-border bg-surface text-foreground-secondary transition-colors hover:bg-surface-muted hover:text-foreground lg:hidden ${FOCUS_RING}`}
    >
      <Menu aria-hidden="true" className="size-5" strokeWidth={1.75} />
    </button>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {/* Skip link: invisible until it receives keyboard focus. */}
      <a
        href={`#${MAIN_ID}`}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:border focus:border-border focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar. Hidden (display: none, so also removed from the
          accessibility tree) below lg. AppSidebar is w-64 and fills this
          wrapper's height. */}
      <div className="hidden h-full shrink-0 lg:flex">
        <AppSidebar />
      </div>

      {/* min-w-0 lets this column shrink below its content width, which is
          what prevents horizontal overflow on narrow screens. While the
          mobile drawer is open the column is inert, so focus and pointer
          input cannot reach the page behind it. */}
      <div className="flex min-w-0 flex-1 flex-col" inert={open}>
        {/* The leading slot always renders a (zero-width at lg) flex item, so
            the header's gap would shift the title right on desktop. The lg
            left padding is reduced by exactly one gap (1rem) to keep the
            desktop layout identical to before. */}
        <AppTopbar leading={menuButton} className="lg:pl-4!" />

        <main
          id={MAIN_ID}
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto focus:outline-none"
        >
          <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile navigation drawer. Mounted only while open and removed from
          the layout at lg and above. It renders the same AppSidebar, so the
          navigation items exist in one place only. */}
      {open ? (
        <div className="fixed inset-0 z-50 overflow-hidden lg:hidden">
          {/* Backdrop: pointer-only; keyboard users close with Escape or the
              close button. */}
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-foreground/40 transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none"
          />

          <div
            ref={dialogRef}
            id={DRAWER_ID}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            tabIndex={-1}
            onClick={handleDrawerClick}
            className="absolute inset-y-0 left-0 flex w-64 bg-surface shadow-lg transition-transform duration-200 ease-out starting:-translate-x-full motion-reduce:transition-none"
          >
            {/* First in DOM order so it is the first Tab stop; sits on the
                backdrop just outside the panel's right edge. */}
            <button
              ref={closeButtonRef}
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setOpen(false)}
              className={`absolute left-full top-4 ml-3 inline-flex size-10 items-center justify-center rounded-full border border-border bg-surface text-foreground shadow-md transition-colors hover:bg-surface-muted ${FOCUS_RING}`}
            >
              <X aria-hidden="true" className="size-5" strokeWidth={1.75} />
            </button>

            {/* Separate layout group so the sidebar's shared active-item
                animation does not cross over to the hidden desktop copy. */}
            <LayoutGroup id="mobile-navigation">
              <AppSidebar />
            </LayoutGroup>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default AppShell;