/**
 * FLEET: Pause / Arrangement, Resume, and one-click Repo.
 * POST /api/public/fleet/rental-pause and /api/public/fleet/repo
 */
import { cleanText, fleetAdmin, fleetAudit, fleetJson, fleetRequestBody, UUID_RE, type FleetDeps } from "@/lib/fleet-api.server";

const FLEET_ACTOR = { userId: null, email: "fleet@drivereal.com", tier: "manager" as const, label: "FLEET (automated)" };

export async function handleFleetRentalPause(request: Request, deps: FleetDeps & { stripe?: any } = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const action = String(body.action ?? "pause").trim().toLowerCase();
  const admin = await fleetAdmin(deps);
  const stripe = deps.stripe ?? null;
  const { pauseRentalArrangement, resumeRentalArrangement } = await import("@/lib/rental-pause.server");
  const result = action === "resume"
    ? await resumeRentalArrangement(admin, stripe, { rentalId })
    : await pauseRentalArrangement(admin, stripe, {
      rentalId,
      resumeOn: String(body.resume_on ?? body.resumeOn ?? ""),
      reason: cleanText(body.reason, 200) || null,
      notes: cleanText(body.notes, 1000) || null,
    });
  await fleetAudit(deps)({
    action: action === "resume" ? "rental.arrangement_resumed_fleet" : "rental.arrangement_paused_fleet",
    summary: result.ok ? `FLEET ${action === "resume" ? "resumed" : "paused"} rental ${rentalId}` : `FLEET pause failed: ${result.error}`,
    entityType: "rental",
    entityId: rentalId,
    metadata: { by: "FLEET", action, ok: result.ok },
  });
  return fleetJson(result.ok ? 200 : 400, result);
}

export async function handleFleetRepo(request: Request, deps: FleetDeps & { stripe?: any } = {}): Promise<Response> {
  const got = await fleetRequestBody(request, deps);
  if ("response" in got) return got.response;
  const body = got.body;
  const rentalId = String(body.rental_id ?? "").trim();
  if (!UUID_RE.test(rentalId)) return fleetJson(400, { ok: false, error: "rental_id must be a UUID." });
  const admin = await fleetAdmin(deps);
  const { runOneClickRepo } = await import("@/lib/one-click-repo.server");
  const result = await runOneClickRepo(admin, deps.stripe ?? null, FLEET_ACTOR, {
    rentalId,
    repoDate: body.repo_date ? String(body.repo_date) : null,
    note: cleanText(body.note, 500) || null,
  });
  await fleetAudit(deps)({
    action: "rental.one_click_repo_fleet",
    summary: result.ok ? `FLEET recorded repo for ${rentalId}` : `FLEET repo failed: ${result.error}`,
    entityType: "rental",
    entityId: rentalId,
    metadata: { by: "FLEET", ok: result.ok },
  });
  return fleetJson(result.ok ? 200 : 400, result);
}
