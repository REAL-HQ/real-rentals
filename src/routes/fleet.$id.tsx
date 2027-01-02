import { createFileRoute, Link, useParams, notFound } from "@tanstack/react-router";
import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { SiteLayout } from "@/components/site/SiteLayout";
import { FadeUp } from "@/components/site/FadeUp";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { galleryFallbackUrl } from "@/lib/gallery-photo";
import { resolvePhotoUrl } from "@/lib/photoUrl";
import { representativePhoto } from "@/lib/marketing-fleet";
import { PublicAvailabilityBadge } from "@/components/site/PublicAvailability";
import { publicOverlayStatusClass, publicOverlayStatusLabel } from "@/lib/public-overlay-badges";
import { VehicleSpecGrid, fuelKind } from "@/components/site/VehicleSpecGrid";
import { PUBLIC_AVAILABILITY_ENABLED, publicAvailability } from "@/lib/public-availability";
import { isPublicHiddenVehicleStatus } from "@/lib/fleet-summary";
import { ORG_ID, weeklyOffer } from "@/lib/public-seo";
import {
  listingBadgeLabel,
  schemaAvailability,
  upcomingBadgeLabel,
} from "@/lib/listing-availability";

const INCLUDED = [
  { lead: "No Deposit.", rest: "" },
  { lead: "Maintenance Included.", rest: "" },
  { lead: "Insurance Included.", rest: "Policy in your name, and approved drivers are covered too." },
  { lead: "Add A Driver.", rest: "Share the car for $100/week, insurance included for both." },
  // Agreement v1.20 Section 10.1: unlimited miles only within 100 miles of Tampa.
  { lead: "Unlimited Miles.", rest: "No per-mile charge within 100 miles of Tampa." },
  { lead: "Driver Support.", rest: "" },
] as const;

export function listingPhotoUrls(photos: string[] | null | undefined): string[] {
  return (photos ?? []).flatMap((item) => {
    const url = resolvePhotoUrl(item);
    return url ? [url] : [];
  });
}

export function wrapPhotoIndex(index: number, count: number, delta: number): number {
  if (count <= 0) return 0;
  return (index + delta + count) % count;
}

export const Route = createFileRoute("/fleet/$id")({
  loader: async ({ params }) => {
    try {
      const { data, error } = await supabase
        .from("vehicles_public")
        .select("*")
        .eq("id", params.id)
        .maybeSingle();
      if (error || !data || isPublicHiddenVehicleStatus(data.status)) throw notFound();
      return { vehicle: data as Tables<"vehicles_public"> };
    } catch {
      throw notFound();
    }
  },
  head: ({ params, loaderData }) => {
    if (!loaderData) {
      return {
        meta: [
          { title: "Vehicle Not Available | REAL RENTALS" },
          { name: "description", content: "This vehicle is no longer listed." },
          { name: "robots", content: "noindex, nofollow" },
        ],
      };
    }
    const v = loaderData?.vehicle;
    const name = v ? `${v.make ?? ""} ${v.model ?? ""}`.trim() : "";
    const title = name
      ? `Rent A ${name} For Uber, Lyft & Delivery | REAL RENTALS`
      : "Vehicle Details | REAL RENTALS";
    const description = name
      ? `Rent a ${name} for rideshare and delivery${v?.weekly_rate ? ` from $${v.weekly_rate}/week` : ""}. Insurance included, unlimited miles, maintenance included, no deposit.`
      : "View specs, pricing, and what's included with this rideshare-ready vehicle.";
    const url = `https://drivereal.com/fleet/${params.id}`;
    const scripts = [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: "https://drivereal.com/" },
            { "@type": "ListItem", position: 2, name: "Vehicles", item: "https://drivereal.com/fleet" },
            { "@type": "ListItem", position: 3, name: name || "Vehicle", item: url },
          ],
        }),
      },
    ];
    if (name) {
      scripts.unshift({
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name,
          description,
          brand: { "@type": "Brand", name: v?.make ?? "REAL RENTALS" },
          url,
          ...(v?.weekly_rate
            ? {
                offers: {
                  ...weeklyOffer(v.weekly_rate),
                  price: String(v.weekly_rate),
                  // InStock is a claim about one real unit, so it is made only
                  // when the back office says that unit is actually available.
                  // A rented, down, or retired vehicle advertises its price
                  // and no availability at all rather than a false one.
                  // An upcoming car (available_from still ahead, Eastern time)
                  // is PreOrder with the day it becomes available, never InStock.
                  ...(v && schemaAvailability(v)
                    ? schemaAvailability(v)!
                    : v.status === "available"
                      ? { availability: "https://schema.org/InStock" }
                      : {}),
                  url,
                  seller: { "@id": ORG_ID },
                },
              }
            : {}),
        }),
      });
    }
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "product" },
        { property: "og:url", content: url },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      links: [{ rel: "canonical", href: url }],
      scripts,
    };
  },
  notFoundComponent: VehicleNotFound,
  component: VehicleDetail,
});

function VehicleNotFound() {
  return (
    <SiteLayout>
      <section className="container-real py-32 text-center">
        <h1 className="text-3xl font-semibold">Vehicle Not Available</h1>
        <p className="mt-3 text-muted-foreground">This vehicle is no longer listed.</p>
        <Link to="/fleet" className="mt-8 inline-flex rounded-lg bg-real-red px-6 py-3 text-sm font-medium text-white">
          Browse Vehicles
        </Link>
      </section>
    </SiteLayout>
  );
}

function VehicleDetail() {
  const { id } = useParams({ from: "/fleet/$id" });
  const loaderVehicle = Route.useLoaderData().vehicle;
  const [v, setV] = useState<Tables<"vehicles_public"> | null>(loaderVehicle);
  const [status, setStatus] = useState<"loading" | "ready" | "missing">(loaderVehicle ? "ready" : "missing");
  const [term, setTerm] = useState<"weekly" | "monthly">("weekly");

  useEffect(() => {
    let active = true;
    supabase
      .from("vehicles_public")
      .select("*")
      .eq("id", id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data || isPublicHiddenVehicleStatus(data.status)) {
          setStatus("missing");
          setV(null);
          return;
        }
        setV(data);
        setStatus("ready");
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (status === "loading" && !v) {
    return (
      <SiteLayout>
        <div className="container-real py-32 text-center text-muted-foreground">Loading…</div>
      </SiteLayout>
    );
  }

  if (!v) {
    return (
      <SiteLayout>
        <div className="container-real py-32 text-center">
          <h1 className="text-2xl font-semibold">Vehicle Not Available</h1>
          <p className="mt-3 text-muted-foreground">
            This vehicle is no longer listed. Browse the current fleet to find another ride.
          </p>
          <Link
            to="/fleet"
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-real-red px-5 py-2.5 text-sm font-medium text-white"
          >
            View Vehicles
          </Link>
        </div>
      </SiteLayout>
    );
  }

  const price = term === "weekly" ? v.weekly_rate : v.monthly_rate ?? Number(v.weekly_rate) * 4;
  const photos = listingPhotoUrls(v.photos);

  return (
    <SiteLayout>
      <section className="container-real pt-8 md:pt-10">
        <FadeUp>
          <Link to="/fleet" className="text-sm text-muted-foreground hover:text-foreground">← Back To Vehicles</Link>
        </FadeUp>
        <FadeUp delay={40}>
          <h1 className="mt-4 max-w-none text-4xl font-semibold md:text-5xl">{v.make} {v.model}</h1>
        </FadeUp>
        <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-2 lg:items-stretch lg:gap-10">
          <div className="lg:sticky lg:top-20 lg:self-start">
            <ListingGallery
              photos={photos}
              fallback={representativePhoto(v.body_type)}
              name={`${v.make} ${v.model}`}
              bodyType={v.body_type}
              vehicleId={v.id}
              status={v.status}
              vehicle={v}
            />
            <Link
              to="/apply"
              search={{ vehicle: v.id ?? undefined }}
              className="mt-4 inline-flex w-full items-center justify-center rounded-lg bg-real-red px-8 py-4 text-sm font-medium text-white hover:opacity-90 transition active:scale-95"
            >
              Book This Car
            </Link>
          </div>
          <FadeUp delay={80} className="lg:flex lg:h-full lg:flex-col">
            {PUBLIC_AVAILABILITY_ENABLED ? (
              <div className="mb-4">
                <PublicAvailabilityBadge availability={publicAvailability(v)} />
              </div>
            ) : null}
            {v.description ? (
              <p className="text-muted-foreground leading-relaxed">{v.description}</p>
            ) : null}

            <div className="mt-5 flex items-center justify-between gap-x-3">
              <div className="inline-flex shrink-0 rounded-lg bg-soft p-1 text-sm">
                {(["weekly", "monthly"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTerm(t)}
                    className={`rounded-lg px-3 py-2 transition sm:px-5 ${term === t ? "bg-white shadow text-foreground" : "text-muted-foreground"}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-baseline gap-1.5 sm:gap-2">
                <span className="text-3xl font-semibold sm:text-4xl md:text-5xl">${Number(price)}</span>
                <span className="text-muted-foreground text-sm">/{term === "weekly" ? "week" : "month"}</span>
              </div>
            </div>

            <VehicleSpecGrid
              className="mt-6"
              variant="boxed"
              bodyTypeLabel={v.body_type ?? "—"}
              seatsLabel={v.seats ? String(v.seats) : "—"}
              doorsLabel={v.doors ? String(v.doors) : "—"}
              fuel={fuelKind(v.fuel_type)}
            />

            <div className="mt-6 lg:mt-auto lg:pt-4">
              <div className="text-sm font-medium mb-3">What's Included</div>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                {INCLUDED.map((item) => (
                  <li key={item.lead} className="flex gap-2 items-start">
                    <Check className="w-4 h-4 text-real-red mt-0.5 shrink-0" />
                    <span>
                      <span className="font-semibold text-foreground">{item.lead}</span>
                      {item.rest ? ` ${item.rest}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </FadeUp>
        </div>
      </section>
    </SiteLayout>
  );
}

function ListingGallery({
  photos,
  fallback,
  name,
  bodyType,
  vehicleId,
  status,
  vehicle,
}: {
  photos: string[];
  fallback: string;
  name: string;
  bodyType: string | null;
  vehicleId: string | null;
  status: string | null;
  vehicle?: Tables<"vehicles_public"> | null;
}) {
  const [index, setIndex] = useState(0);
  // While available_from is ahead (Eastern time) the Status pill is the dated
  // badge. From that day on the car's normal status shows again.
  const upcoming = vehicle ? upcomingBadgeLabel(vehicle) : null;
  const statusLabel = upcoming ?? (vehicle && listingBadgeLabel(vehicle)) ?? (status ? publicOverlayStatusLabel(status) : "");
  const statusClass = upcoming ? publicOverlayStatusClass("coming_soon") : publicOverlayStatusClass(status);
  const [failed, setFailed] = useState(false);
  const touchX = useRef<number | null>(null);
  const count = photos.length;
  const hasGallery = count > 1;
  const current = photos[index] ?? photos[0] ?? null;
  const emptyFallback = vehicleId ? galleryFallbackUrl(vehicleId) : fallback;
  const src = current && !failed ? current : (current ? fallback : emptyFallback);

  useEffect(() => {
    setFailed(false);
  }, [index, current]);

  const go = (delta: number) => {
    if (!hasGallery) return;
    setIndex((i) => wrapPhotoIndex(i, count, delta));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      go(1);
    }
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    touchX.current = event.touches[0]?.clientX ?? null;
  };

  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchX.current;
    touchX.current = null;
    if (start == null) return;
    const dx = (event.changedTouches[0]?.clientX ?? start) - start;
    if (dx > 40) go(-1);
    else if (dx < -40) go(1);
  };

  return (
    <div
      className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-soft outline-none"
      tabIndex={hasGallery ? 0 : undefined}
      role={hasGallery ? "region" : undefined}
      aria-label={hasGallery ? "Vehicle Photos" : undefined}
      onKeyDown={hasGallery ? onKeyDown : undefined}
      onTouchStart={hasGallery ? onTouchStart : undefined}
      onTouchEnd={hasGallery ? onTouchEnd : undefined}
    >
      <ListingPhoto
        src={src}
        fallback={fallback}
        name={name}
        bodyType={bodyType}
        onFailed={() => setFailed(true)}
      />
      {status ? (
        <div className="absolute left-3 top-3 z-10">
          <span
            data-vehicle-status={status.trim().toLowerCase().replace(/\s+/g, "_") || "unknown"}
            data-availability={upcoming ? "upcoming" : undefined}
            className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] ${statusClass}`}
          >
            {statusLabel}
          </span>
        </div>
      ) : null}
      {hasGallery ? (
        <>
          <button
            type="button"
            aria-label="Previous Photo"
            onClick={() => go(-1)}
            className="absolute left-2 top-1/2 z-10 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-foreground shadow-sm hover:bg-white"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            aria-label="Next Photo"
            onClick={() => go(1)}
            className="absolute right-2 top-1/2 z-10 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-foreground shadow-sm hover:bg-white"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="absolute bottom-3 left-0 right-0 z-10 flex items-center justify-center gap-1.5">
            {photos.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Photo ${i + 1}`}
                aria-current={i === index}
                onClick={() => setIndex(i)}
                className={`h-2 w-2 rounded-full ${i === index ? "bg-white" : "bg-white/50"}`}
              />
            ))}
          </div>
          <div className="sr-only" aria-live="polite">
            Photo {index + 1} Of {count}
          </div>
        </>
      ) : null}
    </div>
  );
}

function ListingPhoto({
  src,
  fallback,
  name,
  bodyType,
  onFailed,
}: {
  src: string | null;
  fallback: string;
  name: string;
  bodyType: string | null;
  onFailed?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const real = src && !failed ? src : null;
  return (
    <img
      src={real ?? fallback}
      alt={real ? name : `${name}, representative ${bodyType ?? "sedan"}`}
      className="h-full w-full object-cover"
      onError={() => {
        setFailed(true);
        onFailed?.();
      }}
    />
  );
}
