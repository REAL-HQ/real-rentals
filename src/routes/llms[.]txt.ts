import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import {
  DRIVER_REQUIREMENTS,
  PUBLIC_EMAIL,
  PUBLIC_PHONE_DISPLAY,
  SITE_URL,
} from "@/lib/public-seo";

const BODY = `# REAL RENTALS

> Weekly car rentals for Uber, Lyft, DoorDash, and gig-app drivers in Tampa, FL and the Tampa Bay area.

REAL RENTALS (${SITE_URL}) rents vehicles by the week to rideshare and delivery drivers in Tampa, St. Petersburg, Clearwater, Brandon, and Hillsborough and Pinellas counties.

Rent is weekly only. Insurance is included, routine maintenance is included, and miles are unlimited.

## What's included

- Insurance included, with the policy in the driver's name
- Routine maintenance
- Unlimited miles
- No security deposit

## Driver requirements

${DRIVER_REQUIREMENTS.map((item) => `- ${item}`).join("\n")}

## Pages

- [Tampa weekly car rentals](${SITE_URL}/tampa)
- [Vehicles](${SITE_URL}/fleet)
- [How it works](${SITE_URL}/how-it-works)
- [FAQ](${SITE_URL}/faq)
- [Apply](${SITE_URL}/apply)
- [Contact](${SITE_URL}/contact)
- [Owner Program](${SITE_URL}/owners)

## Contact

- Phone: ${PUBLIC_PHONE_DISPLAY}
- Email: ${PUBLIC_EMAIL}
- Service area: Tampa and the Tampa Bay area, Florida
- Hours: Monday to Friday, 9am to 5pm
`;

export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: async () => {
        return new Response(BODY, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
