import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSessionIsolation } from "@/lib/session-isolation";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { installChunkReloadListener, isChunkLoadError, reloadOnceForChunkError } from "../lib/chunk-reload";
import { Toaster } from "@/components/ui/sonner";
import { FileDropBridge } from "@/components/FileDropBridge";
import { captureAttribution } from "@/lib/attribution";
import { GOOGLE_ADS_BOOTSTRAP, isCredentialTrackingPath } from "@/lib/tracking-url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page Not Found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go Home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    // A script file from an older build is gone: refresh once for the new build.
    if (reloadOnceForChunkError(error)) return;
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This Page Didn't Load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              if (isChunkLoadError(error)) {
                window.location.reload();
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try Again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go Home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // Keep native controls (select dropdowns, scrollbars) light even when
      // the user's OS is in dark mode — dropdown menus must stay white.
      { name: "color-scheme", content: "light" },
      // viewport-fit=cover so env(safe-area-inset-*) is non-zero on a
      // notched phone — without it the sticky Continue bar sits under the
      // home indicator.
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" },
      { title: "Weekly Car Rentals for Uber, Lyft & DoorDash in Tampa, FL | REAL RENTALS" },
      {
        name: "description",
        content:
          "Weekly car rentals for Uber, Lyft, DoorDash and gig drivers in Tampa, FL. Insurance included, unlimited miles, maintenance included, no deposit, and fast approval.",
      },
      { name: "author", content: "REAL RENTALS" },
      // Installable app (Add to Home Screen). No service worker: admin data
      // always comes fresh from the network.
      { name: "theme-color", content: "#D03020" },
      { name: "application-name", content: "Real Rentals" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Real Rentals" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { property: "og:title", content: "Weekly Car Rentals for Uber, Lyft & DoorDash in Tampa, FL | REAL RENTALS" },
      {
        property: "og:description",
        content:
          "Weekly car rentals for Uber, Lyft, DoorDash and gig drivers in Tampa, FL. Insurance included, unlimited miles, maintenance included, no deposit, and fast approval.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Weekly Car Rentals for Uber, Lyft & DoorDash in Tampa, FL | REAL RENTALS" },
      {
        name: "twitter:description",
        content:
          "Weekly car rentals for Uber, Lyft, DoorDash and gig drivers in Tampa, FL. Insurance included, unlimited miles, maintenance included, no deposit, and fast approval.",
      },
      {
        property: "og:image",
        content: "https://drivereal.com/og-image.png",
      },
      {
        name: "twitter:image",
        content: "https://drivereal.com/og-image.png",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Poppins:wght@700;900&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // /thank-you loads the same Google tag live uses. Credential routes
  // (/login, /sign, /card, /invite) omit it so the HTML never asks for
  // gtag.js. Every loaded page passes a sanitized page_location.
  const ads = isCredentialTrackingPath(pathname) ? null : (
    <script dangerouslySetInnerHTML={{ __html: GOOGLE_ADS_BOOTSTRAP }} />
  );
  return (
    <html lang="en">
      <head>
        {ads}
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  // Nothing cached for one signed-in person survives into the next one's
  // session on this browser. See session-isolation.ts.
  useSessionIsolation(queryClient);

  // Capture gclid / utm_* / landing_page / referrer on first client render so
  // they survive navigation through the marketing site into /apply and the
  // thank-you wizard. First-touch wins.
  useEffect(() => {
    captureAttribution();
  }, []);

  // After a publish, refresh once when an old build's script file is missing.
  useEffect(() => {
    installChunkReloadListener();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster />
      <FileDropBridge />
    </QueryClientProvider>
  );
}
