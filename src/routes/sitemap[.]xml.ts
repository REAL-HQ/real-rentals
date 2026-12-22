import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";

const BASE_URL = "https://drivereal.com";

interface SitemapEntry {
  path: string;
  changefreq?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: string;
  lastmod?: string;
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const lastmod = new Date().toISOString().slice(0, 10);
        const entries: SitemapEntry[] = [
          { path: "/", changefreq: "weekly", priority: "1.0", lastmod },
          { path: "/tampa", changefreq: "weekly", priority: "0.9", lastmod },
          { path: "/fleet", changefreq: "weekly", priority: "0.9", lastmod },
          { path: "/how-it-works", changefreq: "monthly", priority: "0.7", lastmod },
          { path: "/faq", changefreq: "monthly", priority: "0.6", lastmod },
          { path: "/contact", changefreq: "monthly", priority: "0.6", lastmod },
          { path: "/apply", changefreq: "monthly", priority: "0.8", lastmod },
          { path: "/owners", changefreq: "monthly", priority: "0.6" },
          { path: "/investor-faq", changefreq: "monthly", priority: "0.4", lastmod },
          { path: "/privacy", changefreq: "yearly", priority: "0.3", lastmod },
          { path: "/terms", changefreq: "yearly", priority: "0.3", lastmod },
          { path: "/sms-consent", changefreq: "yearly", priority: "0.3", lastmod },
        ];
        const seen = new Set(entries.map((e) => e.path));

        try {
          const { data: sites } = await supabase
            .from("sites")
            .select("slug")
            .eq("is_published", true);
          for (const s of sites ?? []) {
            if (!s.slug) continue;
            const path = `/${s.slug}`;
            if (seen.has(path)) continue;
            seen.add(path);
            entries.push({ path, changefreq: "weekly", priority: "0.8", lastmod });
          }
        } catch {
          // City pages are omitted when the database is unreachable.
        }

        try {
          const { data: vehicles } = await supabase
            .from("vehicles_public")
            .select("id")
            .neq("status", "retired")
            .neq("status", "sold")
            .neq("status", "archived")
            .neq("status", "for_sale");
          for (const v of vehicles ?? []) {
            entries.push({ path: `/fleet/${v.id}`, changefreq: "weekly", priority: "0.6", lastmod });
          }
        } catch {
          // Vehicle pages are omitted when the database is unreachable.
        }

        const urls = entries.map((e) =>
          [
            `  <url>`,
            `    <loc>${BASE_URL}${e.path}</loc>`,
            e.lastmod ? `    <lastmod>${e.lastmod}</lastmod>` : `    <lastmod>${lastmod}</lastmod>`,
            e.changefreq ? `    <changefreq>${e.changefreq}</changefreq>` : null,
            e.priority ? `    <priority>${e.priority}</priority>` : null,
            `  </url>`,
          ]
            .filter(Boolean)
            .join("\n"),
        );

        const xml = [
          `<?xml version="1.0" encoding="UTF-8"?>`,
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
          ...urls,
          `</urlset>`,
        ].join("\n");

        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
