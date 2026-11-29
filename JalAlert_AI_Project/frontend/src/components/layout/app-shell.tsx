import type { ReactNode } from "react";

import AppSidebar from "@/components/layout/app-sidebar";
import AppTopbar from "@/components/layout/app-topbar";

export type AppShellProps = {
  readonly children: ReactNode;
};

const MAIN_ID = "main-content";

export function AppShell({ children }: AppShellProps) {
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
          what prevents horizontal overflow on narrow screens. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <AppTopbar />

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
    </div>
  );
}

export default AppShell;