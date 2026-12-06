import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireStaff } from "@/lib/roles.server";
import { smsSkipMessage } from "@/lib/sms-messages";
import { conversationUnreadCount, sumUnread, unreadRowFromMessage } from "@/lib/message-unread";

// Unified, channel-aware staff inbox. A conversation belongs to a PERSON
// (an application row); each message carries its own channel. Sending goes
// only through the canonical senders (email.server sendEmail, sms.server
// sendSms) — never a parallel provider path — and a message's delivery state
// is only ever what the provider reported, never assumed.

export type Channel = "sms" | "email" | "internal" | "system";
export type ChannelAvailability = { available: boolean; reason: string | null; address: string | null };

export type ConversationSummary = {
  applicationId: string;
  name: string;
  status: string | null;
  lastBody: string;
  lastChannel: Channel;
  lastAt: string;
  unread: number;
  /** "owner" rows are in-app Owner threads (Manager and up); the key is owner:<partner id>. */
  kind?: "person" | "owner";
  partnerId?: string;
  /** messages.kind of the newest row, for example in_app. */
  lastKind?: string | null;
  lastDirection?: string;
};

export type ThreadMessage = {
  id: string;
  body: string;
  subject: string | null;
  channel: Channel;
  direction: "inbound" | "outbound" | "internal";
  deliveryState: string | null;
  deliveryError: string | null;
  toAddress: string | null;
  createdAt: string;
};

export type PersonInfo = {
  applicationId: string;
  name: string;
  status: string | null;
  phone: string | null;
  email: string | null;
  vehicle: string | null;
  email_channel: ChannelAvailability;
  sms_channel: ChannelAvailability;
  /** "driver" once the person has (had) a rental; otherwise "applicant". */
  kind: "driver" | "applicant";
  smsConsent: boolean;
  smsOptedOut: boolean;
  /** One short line under the composer: which number texts come from, or Test Mode. */
  smsNote: string | null;
  /** Allowlisted Quo numbers staff may text from (empty unless Quo is set up). */
  smsSenders: SmsSenderOption[];
  /** Pre-selected sender: the line this conversation last used, else the default. */
  smsDefaultFrom: string | null;
};

export type SmsSenderOption = { id: string; label: string };

export type RentalInfo = {
  id: string;
  status: string;
  /** Rental vehicle id for the thread header (thumbnail, plate, VIN last 6). */
  vehicleId?: string | null;
  vehicle: string | null;
  unitNumber: string | null;
  start: string | null;
  end: string | null;
  weeklyRate: number | null;
  /** Manager+ only; null for Coordinators (finance is withheld server-side). */
  balanceDue: number | null;
};

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function channelsFor(sb: any, app: { id: string; email: string | null; phone: string | null; sms_consent: boolean | null; sms_opt_out_at: string | null }) {
  const { toE164, isOptedOut } = await import("@/lib/sms.server");
  const email: ChannelAvailability = !app.email
    ? { available: false, reason: "No email address on file.", address: null }
    : !process.env.RESEND_API_KEY
      ? { available: false, reason: "Email sending is not configured.", address: app.email }
      : { available: true, reason: null, address: app.email };
  const e164 = toE164(app.phone);
  const { smsConfigured } = await import("@/lib/sms-provider.server");
  const twilio = smsConfigured();
  let sms: ChannelAvailability;
  if (!e164) sms = { available: false, reason: "No valid mobile number on file.", address: null };
  else if (!twilio) sms = { available: false, reason: "Texting is not set up yet (no SMS provider connected).", address: e164 };
  else if (app.sms_opt_out_at || (await isOptedOut(sb, e164))) sms = { available: false, reason: "This person opted out of texts.", address: e164 };
  else if (!app.sms_consent) sms = { available: false, reason: "No text-message consent on file.", address: e164 };
  else sms = { available: true, reason: null, address: e164 };
  return { email, sms };
}

/**
 * Sending-number choices plus the conversation's last line. "Last line" is
 * the newest Quo-logged text to or from this phone (outbound rows store the
 * number we sent from; inbound rows the number they texted), and it only
 * counts when that number is still allowlisted.
 */
async function sendersFor(sb: any, e164: string | null): Promise<{ smsSenders: SmsSenderOption[]; smsDefaultFrom: string | null }> {
  const { smsProviderStatus, quoSenders, quoSenderFor } = await import("@/lib/sms-provider.server");
  if (smsProviderStatus().provider !== "quo") return { smsSenders: [], smsDefaultFrom: null };
  const list = quoSenders();
  const smsSenders = list.map((s) => ({ id: s.id, label: `${s.label} ${s.display}` }));
  let smsDefaultFrom = list[0].id;
  if (e164) {
    try {
      const { data } = await sb
        .from("outbound_messages")
        .select("from_address")
        .eq("channel", "sms")
        .eq("provider", "quo")
        .eq("to_address", e164)
        .in("status", ["queued", "sent"])
        .order("created_at", { ascending: false })
        .limit(1);
      const last = quoSenderFor(Array.isArray(data) ? data[0]?.from_address : null);
      if (last) smsDefaultFrom = last.id;
    } catch {
      /* default line */
    }
  }
  return { smsSenders, smsDefaultFrom };
}

async function smsNoteFor(): Promise<string | null> {
  const { smsProviderStatus } = await import("@/lib/sms-provider.server");
  const p = smsProviderStatus();
  if (!p.ready) return null;
  if (p.dryRun) return "Test Mode: texts are logged here, not sent.";
  if (p.provider === "quo") return "Sent through Quo.";
  return null;
}

/** Effective state: email rows follow the webhook-tracked delivery record. */
function effectiveState(m: any, deliveries: Record<string, string>): string | null {
  if (m.email_delivery_id && deliveries[m.email_delivery_id]) return deliveries[m.email_delivery_id];
  return m.delivery_state ?? null;
}

export const listConversations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ conversations: ConversationSummary[]; unread: number }> => {
    const actor = await requireStaff(context.userId);
    const sb = await admin();
    const { data: rows, error } = await sb
      .from("messages")
      .select("application_id, body, channel, kind, direction, read, delivery_state, to_address, created_at")
      .not("application_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);
    const by = new Map<string, any[]>();
    for (const r of rows ?? []) {
      const arr = by.get(r.application_id as string) ?? [];
      arr.push(r);
      by.set(r.application_id as string, arr);
    }
    // Quo replies the team already sent (stored, or a bounded read of Quo's
    // outgoing messages) join the thread before the unread count. A failure
    // leaves today's rows in place.
    try {
      const { syncQuoRepliesForUnread } = await import("@/lib/quo-read.server");
      await syncQuoRepliesForUnread(sb, by);
    } catch {
      console.error("[messages] quo read sync skipped");
    }
    const ids = [...by.keys()];
    const names: Record<string, { name: string; status: string | null }> = {};
    if (ids.length) {
      const { data: apps } = await sb.from("applications").select("id, full_name, email, status").in("id", ids);
      for (const a of apps ?? []) names[a.id] = { name: a.full_name || a.email || "Unnamed", status: a.status };
    }
    const parts: number[] = [];
    const conversations: ConversationSummary[] = ids.map((id) => {
      const items = by.get(id)!;
      const latest = items[0];
      const u = conversationUnreadCount(items.map(unreadRowFromMessage));
      parts.push(u);
      return {
        applicationId: id,
        name: names[id]?.name ?? "Unknown person",
        status: names[id]?.status ?? null,
        lastBody: latest.body,
        lastChannel: latest.channel,
        lastAt: latest.created_at,
        unread: u,
        kind: "person" as const,
        lastKind: latest.kind ?? null,
        lastDirection: latest.direction,
      };
    });
    // In-app Owner threads join the same list for Manager and up.
    const { tierAllows } = await import("@/lib/roles");
    if (tierAllows(actor.tier, "manager")) {
      const { listOwnerConversationsFor } = await import("@/lib/owner-messages.server");
      for (const o of await listOwnerConversationsFor(sb)) {
        parts.push(o.unread);
        conversations.push({
          applicationId: o.key,
          name: o.name,
          status: o.status,
          lastBody: o.lastBody,
          lastChannel: o.lastChannel as Channel,
          lastAt: o.lastAt,
          unread: o.unread,
          kind: "owner",
          partnerId: o.partnerId,
          lastKind: o.lastKind,
          lastDirection: o.lastDirection,
        });
      }
      conversations.sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
    }
    return { conversations, unread: sumUnread(parts) };
  });

export const getConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ person: PersonInfo; messages: ThreadMessage[]; rental: RentalInfo | null }> => {
    const actor = await requireStaff(context.userId);
    const sb = await admin();
    const { data: app, error } = await sb
      .from("applications")
      .select("id, full_name, email, phone, status, vehicle_id, sms_consent, sms_opt_out_at")
      .eq("id", data.applicationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!app) throw new Error("Person not found.");
    let vehicle: string | null = null;
    if (app.vehicle_id) {
      const { data: v } = await sb.from("vehicles").select("unit_number, year, make, model").eq("id", app.vehicle_id).maybeSingle();
      if (v) vehicle = [v.unit_number, [v.year, v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
    }
    const { email, sms } = await channelsFor(sb, app as any);
    const { data: rentalRow } = await sb
      .from("rentals")
      .select("id, status, vehicle_id, start_date, end_date, weekly_rate")
      .eq("application_id", app.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    let rental: RentalInfo | null = null;
    if (rentalRow) {
      const { data: rv } = rentalRow.vehicle_id
        ? await sb.from("vehicles").select("unit_number, year, make, model").eq("id", rentalRow.vehicle_id).maybeSingle()
        : { data: null as any };
      let balanceDue: number | null = null;
      if (actor.tier === "manager" || actor.tier === "owner") {
        // Same outstanding rule as the driver portal balance.
        const { data: unpaid } = await sb.from("payments").select("amount").eq("rental_id", rentalRow.id).in("status", ["pending", "failed", "past_due"]);
        balanceDue = (unpaid ?? []).reduce((t: number, p: any) => t + Number(p.amount ?? 0), 0);
      }
      rental = {
        id: rentalRow.id,
        status: rentalRow.status,
        vehicleId: rentalRow.vehicle_id ?? null,
        vehicle: rv ? [rv.year, rv.make, rv.model].filter(Boolean).join(" ") || null : null,
        unitNumber: rv?.unit_number ?? null,
        start: rentalRow.start_date,
        end: rentalRow.end_date,
        weeklyRate: rentalRow.weekly_rate == null ? null : Number(rentalRow.weekly_rate),
        balanceDue,
      };
    }
    const { data: msgs } = await sb
      .from("messages")
      .select("id, body, subject, channel, direction, delivery_state, delivery_error, email_delivery_id, to_address, created_at")
      .eq("application_id", data.applicationId)
      .order("created_at", { ascending: true })
      .limit(500);
    const dIds = (msgs ?? []).map((m: any) => m.email_delivery_id).filter(Boolean);
    const deliveries: Record<string, string> = {};
    if (dIds.length) {
      const { data: d } = await sb.from("email_deliveries").select("id, state").in("id", dIds);
      for (const x of d ?? []) deliveries[x.id] = x.state;
    }
    return {
      person: {
        applicationId: app.id,
        name: app.full_name || app.email || "Unnamed",
        status: app.status,
        phone: app.phone,
        email: app.email,
        vehicle,
        email_channel: email,
        sms_channel: sms,
        kind: rental ? "driver" : "applicant",
        smsConsent: !!(app as any).sms_consent,
        smsOptedOut: !!(app as any).sms_opt_out_at,
        smsNote: await smsNoteFor(),
        ...(await sendersFor(sb, sms.address)),
      },
      rental,
      messages: (msgs ?? []).map((m: any) => ({
        id: m.id,
        body: m.body,
        subject: m.subject,
        channel: m.channel,
        direction: m.direction,
        deliveryState: effectiveState(m, deliveries),
        deliveryError: m.delivery_error,
        toAddress: m.to_address,
        createdAt: m.created_at,
      })),
    };
  });

export const markConversationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireStaff(context.userId);
    const sb = await admin();
    await sb.from("messages").update({ read: true }).eq("application_id", data.applicationId).eq("direction", "inbound").eq("read", false);
    return { ok: true };
  });

export const searchMessagePeople = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ q: z.string().trim().min(2).max(80) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireStaff(context.userId);
    const sb = await admin();
    // Strict allowlist: letters, digits, space and the few characters names,
    // emails and phones use. Anything that could alter PostgREST filter
    // syntax (commas, parens, quotes, %, *, backslash, colon) is dropped.
    const q = data.q.replace(/[^\p{L}\p{N} @._+-]/gu, " ").replace(/\s+/g, " ").trim();
    if (q.length < 2) return [];
    const pattern = "%" + q + "%";
    const filter = ["full_name", "email", "phone"].map((col) => col + ".ilike." + pattern).join(",");
    const { data: rows } = await sb
      .from("applications")
      .select("id, full_name, email, phone, status")
      .or(filter)
      .order("created_at", { ascending: false })
      .limit(10);
    return (rows ?? []).map((r: any) => ({ id: r.id as string, name: (r.full_name || r.email || "Unnamed") as string, status: r.status as string | null, hasEmail: !!r.email, hasPhone: !!r.phone }));
  });

function escapeHtml(v: string) {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const sendStaffMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      applicationId: z.string().uuid(),
      channel: z.enum(["email", "sms"]),
      body: z.string().trim().min(1).max(4000),
      subject: z.string().trim().max(200).optional(),
      /** Quo number id; checked against the server allowlist in sendSms. */
      fromId: z.string().trim().regex(/^PN[A-Za-z0-9]{1,40}$/).optional(),
      /** Set only after the staff member chose Contact Anyway on the "On DNC List" popup. */
      dncAcknowledged: z.boolean().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; state: string; error?: string }> => {
    await requireStaff(context.userId);
    const sb = await admin();
    // Internal DNC List: the popup is the warning; the server refuses a send the
    // browser did not confirm (an old tab, a missed entry point).
    if (!data.dncAcknowledged) {
      const { activeDncForApplication } = await import("@/lib/dnc.server");
      if (await activeDncForApplication(sb, data.applicationId)) {
        const { DNC_UNCONFIRMED_ERROR } = await import("@/lib/dnc");
        return { ok: false, state: "skipped", error: DNC_UNCONFIRMED_ERROR };
      }
    }
    const { data: app } = await sb
      .from("applications")
      .select("id, full_name, email, phone, sms_consent, sms_opt_out_at")
      .eq("id", data.applicationId)
      .maybeSingle();
    if (!app) return { ok: false, state: "failed", error: "Person not found." };
    const ch = await channelsFor(sb, app as any);
    const avail = data.channel === "email" ? ch.email : ch.sms;
    if (!avail.available) return { ok: false, state: "skipped", error: avail.reason ?? "Channel unavailable." };
    if (data.channel === "sms" && data.fromId) {
      const { resolveQuoSender } = await import("@/lib/sms-provider.server");
      if (!resolveQuoSender(data.fromId) || (await import("@/lib/sms-provider.server")).smsProviderStatus().provider !== "quo") {
        return { ok: false, state: "skipped", error: "That sending number isn't allowed." };
      }
    }
    if (data.channel === "sms" && data.body.length > 1600) return { ok: false, state: "skipped", error: "Texts can be at most 1600 characters." };

    const { data: row, error: insErr } = await sb
      .from("messages")
      .insert({
        thread_id: data.applicationId,
        application_id: data.applicationId,
        body: data.body,
        subject: data.channel === "email" ? (data.subject || "A message from REAL RENTALS") : null,
        kind: "admin",
        sender_id: context.userId,
        channel: data.channel,
        direction: "outbound",
        delivery_state: "sending",
        to_address: avail.address,
        read: true,
      } as any)
      .select("id")
      .single();
    if (insErr || !row) return { ok: false, state: "failed", error: insErr?.message ?? "Could not save message." };

    let state = "failed";
    let err: string | null = null;
    let deliveryId: string | null = null;
    if (data.channel === "email") {
      const { sendEmail } = await import("@/lib/email.server");
      const first = (app.full_name || "").split(/\s+/)[0];
      const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111">${first ? `<p>Hi ${escapeHtml(first)},</p>` : ""}${escapeHtml(data.body).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("")}<p>— REAL RENTALS</p></div>`;
      const r = await sendEmail({ to: avail.address!, subject: data.subject || "A message from REAL RENTALS", html, track: { workflow: "staff_message" } });
      state = r.ok ? "accepted" : "failed";
      err = r.ok ? null : (r.error ?? "Send failed").slice(0, 500);
      deliveryId = r.deliveryId ?? null;
    } else {
      const { sendSms } = await import("@/lib/sms.server");
      const r = await sendSms({ to: avail.address!, body: data.body, kind: "staff_message", applicationId: data.applicationId, fromId: data.fromId ?? null });
      if (r.ok) state = "sent";
      else if ("skipped" in r && r.skipped) {
        state = r.reason === "dry_run" ? "test_mode" : "skipped";
        err = smsSkipMessage(r.reason);
      }
      else { state = "failed"; err = "error" in r ? r.error : "Send failed"; }
    }
    // messages.delivery_state allows no "test_mode"; the row says skipped + why.
    await sb.from("messages").update({ delivery_state: state === "test_mode" ? "skipped" : state, delivery_error: err, email_delivery_id: deliveryId } as any).eq("id", row.id);
    return { ok: state === "accepted" || state === "sent", state, error: err ?? undefined };
  });
