/**
 * Public SEO facts for drivereal.com. Keep this file free of street
 * addresses, daily-rent wording, and tracking or recovery details.
 */
import { DEFAULT_BUSINESS_PHONE, formatBusinessPhone } from "@/lib/company";
import { MIN_RENTER_AGE } from "@/lib/renter-age";

export const SITE_URL = "https://drivereal.com";
export const ORG_ID = `${SITE_URL}/#organization`;
export const ORG_NAME = "REAL RENTALS";
export const PUBLIC_EMAIL = "team@drivereal.com";
export const PUBLIC_PHONE_E164 = DEFAULT_BUSINESS_PHONE;
export const PUBLIC_PHONE_DISPLAY = formatBusinessPhone(DEFAULT_BUSINESS_PHONE);
export const LOGO_URL = `${SITE_URL}/logo.png`;
export const OG_IMAGE_URL = `${SITE_URL}/og-image.png`;

export const TAMPA_AREA_SERVED = [
  { "@type": "City", name: "Tampa" },
  { "@type": "AdministrativeArea", name: "Tampa Bay" },
  { "@type": "City", name: "St. Petersburg" },
  { "@type": "City", name: "Clearwater" },
  { "@type": "City", name: "Brandon" },
  { "@type": "AdministrativeArea", name: "Hillsborough County" },
  { "@type": "AdministrativeArea", name: "Pinellas County" },
] as const;

export const OPENING_HOURS = {
  "@type": "OpeningHoursSpecification",
  dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  opens: "09:00",
  closes: "17:00",
} as const;

export function postalAddress(locality: string, region = "FL") {
  return {
    "@type": "PostalAddress",
    addressLocality: locality,
    addressRegion: region,
    addressCountry: "US",
  };
}

export function organizationNode() {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: ORG_NAME,
    url: SITE_URL,
    logo: LOGO_URL,
    email: PUBLIC_EMAIL,
    telephone: PUBLIC_PHONE_E164,
    areaServed: { "@type": "AdministrativeArea", name: "Tampa Bay, FL" },
    address: postalAddress("Tampa", "FL"),
    description:
      "Weekly car rentals for Uber, Lyft, DoorDash and gig drivers in Tampa, FL. Insurance included, unlimited miles, no deposit, maintenance included.",
  };
}

export function weeklyOffer(price?: number | string | null) {
  const spec: Record<string, unknown> = {
    "@type": "UnitPriceSpecification",
    priceCurrency: "USD",
    unitText: "WEEK",
  };
  if (price !== null && price !== undefined && price !== "") {
    spec.price = String(price);
  }
  return {
    "@type": "Offer",
    priceCurrency: "USD",
    priceSpecification: spec,
    seller: { "@id": ORG_ID },
  };
}

export const DRIVER_REQUIREMENTS = [
  `${MIN_RENTER_AGE} or older`,
  "Valid U.S. driver's license held for at least one year",
  "Reasonably clean driving record",
  "Active or pending Uber, Lyft, DoorDash, or similar gig account",
  "Payment method for weekly rent",
  "No credit check",
] as const;
