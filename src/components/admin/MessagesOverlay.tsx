import { formatStatusLabel } from "@/lib/ui-display-labels";
import { AppSelect } from "@/components/ui/app-select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  X, Search, SquarePen, CheckCheck, ArrowLeft, Info, Mail, MessageSquare, Send, Loader2, ExternalLink, Phone, Car, StickyNote,
} from "lucide-react";
import {
  listConversations, getConversation, markConversationRead, searchMessagePeople, sendStaffMessage,
  type ConversationSummary, type ThreadMessage, type PersonInfo, type RentalInfo,
} from "@/lib/messages.functions";
import { fmtDate } from "@/lib/date-format";
import { DncBadge, useDnc } from "@/components/admin/DncGuard";
import {
  ChatAvatar, ChatBanner, ChatComposer, ChatContextPanel, ChatConversationRow, ChatFilterSelect, ChatThreadHeader, ChatThreadMessages,
  quoteForReply, type ChatMessage, type ChatPerson,
} from "@/components/inbox/ChatInbox";
import {
  getOwnerConversation, markOwnerConversationRead, searchMessageOwners, sendStaffOwnerMessage,
} from "@/lib/owner-messages.functions";
import { channelLabelFor, ownerConversationKey, partnerIdFromKey } from "@/lib/owner-messages";
import { LinkedVehicleCell } from "@/components/admin/VehicleCell";
import { rentalContextLine } from "@/lib/inbox-rental-context";
import { conversationHasUnread } from "@/lib/message-unread";

/** One line under the thread header: the rental's vehicle (thumbnail, plate, VIN last 6), status, dates and rate. */
export function RentalContextStrip({ rental }: { rental: RentalInfo }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2 border-b border-[#EDEDF0] bg-[#FAFAFB] shrink-0" data-testid="thread-rental-context">
      {rental.vehicleId ? <LinkedVehicleCell vehicleId={rental.vehicleId} fallback={{ label: rental.vehicle }} size="sm" /> : rental.vehicle ? <span className="text-[13px] font-medium text-[#111114]">{rental.vehicle}</span> : null}
      <span className="text-[12.5px] text-[#55555E]">{rentalContextLine(rental)}</span>
    </div>
  );
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? "").join("") || "?";
}
const AV = ["#E5484D", "#0EA5E9", "#F59E0B", "#3B82F6", "#8B5CF6", "#10B981", "#EC4899", "#F97316"];
function avColor(key: string) {
  let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AV[h % AV.length];
}
function Avatar({ name, id, size = 40 }: { name: string; id: string; size?: number }) {
  return (
    <div style={{ width: size, height: size, background: avColor(id), fontSize: size * 0.4 }}
      className="rounded-full text-white grid place-items-center font-semibold shrink-0">{name.trim()[0]?.toUpperCase() ?? "?"}</div>
  );
}
function fmtAgo(iso: string) {
  const m = Math.max(0, (Date.now() - new Date(iso).getTime()) / 6e4);
  if (m < 60) return `${Math.max(1, Math.round(m))}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
}
function fmtWhen(iso: string) {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : fmtDate(d);
}
function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return fmtDate(d);
}
const STATE_LABEL: Record<string, string> = {
  sending: "Sending…", accepted: "Sent", sent: "Sent", delivered: "Delivered", failed: "Not delivered",
  bounced: "Bounced", complained: "Marked as spam", skipped: "Not sent",
};
const CH_ICON = { email: Mail, sms: MessageSquare, internal: StickyNote, system: Info } as const;
const CH_LABEL = { email: "Email", sms: "Text", internal: "Note", system: "System" } as const;

type Filter = "all" | "unread" | "attention";
type LabelFilter = "all" | "reply" | "owners" | "drivers" | "sms" | "email";
const VIEW_OPTIONS = [
  { value: "all", label: "All Conversations" },
  { value: "attention", label: "Attention" },
  { value: "unread", label: "Unread" },
];
const LABEL_OPTIONS = [
  { value: "all", label: "All Labels" },
  { value: "reply", label: "Needs Reply" },
  { value: "owners", label: "Owners" },
  { value: "drivers", label: "Drivers" },
  { value: "sms", label: "Texts" },
  { value: "email", label: "Emails" },
];

export function MessagesOverlay({
  open, applicationId, onSelect, onClose, onUnreadChange,
}: {
  open: boolean;
  /** Selected conversation, owned by the URL so close returns exactly to where you were. */
  applicationId: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
  onUnreadChange?: (n: number) => void;
}) {
  const list = useServerFn(listConversations);
  const get = useServerFn(getConversation);
  const markRead = useServerFn(markConversationRead);
  const search = useServerFn(searchMessagePeople);
  const send = useServerFn(sendStaffMessage);
  const getOwner = useServerFn(getOwnerConversation);
  const markOwnerRead = useServerFn(markOwnerConversationRead);
  const sendOwner = useServerFn(sendStaffOwnerMessage);
  const searchOwners = useServerFn(searchMessageOwners);
  const { confirmContact, lookup: dncLookup } = useDnc();

  const [convs, setConvs] = useState<ConversationSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [thread, setThread] = useState<{ person: PersonInfo; messages: ThreadMessage[]; rental: RentalInfo | null } | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [mobile, setMobile] = useState<"list" | "thread" | "info">("list");
  const [showInfo, setShowInfo] = useState(true);
  const [composing, setComposing] = useState(false);
  const [people, setPeople] = useState<Awaited<ReturnType<typeof search>>>([]);
  const [peopleQ, setPeopleQ] = useState("");
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [fromId, setFromId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [chFilter, setChFilter] = useState<LabelFilter>("all");
  const [ownerThread, setOwnerThread] = useState<Awaited<ReturnType<typeof getOwner>> | null>(null);
  const [owners, setOwners] = useState<Awaited<ReturnType<typeof searchOwners>>>([]);
  const ownerKey = partnerIdFromKey(applicationId) ? applicationId : null;
  const [tab, setTab] = useState<"details" | "rental">("details");
  const endRef = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    try {
      const r = await list();
      setConvs(r.conversations);
      onUnreadChange?.(r.unread);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load messages");
      setConvs([]);
    }
  }, [list, onUnreadChange]);

  const loadThread = useCallback(async (id: string) => {
    setLoadingThread(true);
    const pid = partnerIdFromKey(id);
    try {
      if (pid) {
        const r = await getOwner({ data: { partnerId: pid } });
        setOwnerThread(r);
        void markOwnerRead({ data: { partnerId: pid } }).then(loadList);
        return;
      }
      const r = await get({ data: { applicationId: id } });
      setThread(r);
      setFromId(r.person.smsDefaultFrom ?? null);
      setChannel(r.person.email_channel.available ? "email" : r.person.sms_channel.available ? "sms" : "email");
      const last = [...r.messages].reverse().find((m) => m.channel === "email" || m.channel === "sms");
      if (last && (last.channel === "email" ? r.person.email_channel.available : r.person.sms_channel.available)) setChannel(last.channel as "email" | "sms");
      void markRead({ data: { applicationId: id } }).then(loadList);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open conversation");
      setThread(null);
      setOwnerThread(null);
    } finally {
      setLoadingThread(false);
    }
  }, [get, getOwner, markRead, markOwnerRead, loadList]);

  useEffect(() => { if (open) void loadList(); }, [open, loadList]);
  // Only re-run when the open target changes. Including loadThread in the
  // deps re-fired every render (useServerFn identities), which left the
  // pane stuck on "Loading…" for applicants with no prior thread.
  useEffect(() => {
    if (!open) return;
    if (applicationId) {
      setComposing(false);
      setMobile("thread");
      setThread(null);
      setOwnerThread(null);
      void loadThread(applicationId);
    } else {
      setThread(null);
      setMobile("list");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open + applicationId only
  }, [open, applicationId]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [thread?.messages.length]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  useEffect(() => {
    if (!composing || peopleQ.trim().length < 2) { setPeople([]); setOwners([]); return; }
    const t = setTimeout(() => {
      void search({ data: { q: peopleQ } }).then(setPeople).catch(() => setPeople([]));
      void searchOwners({ data: { q: peopleQ } }).then(setOwners).catch(() => setOwners([]));
    }, 250);
    return () => clearTimeout(t);
  }, [composing, peopleQ, search, searchOwners]);

  const shown = useMemo(() => {
    let l = convs ?? [];
    if (filter === "unread") l = l.filter((c) => conversationHasUnread(c.unread));
    if (filter === "attention") l = l.filter((c) => conversationHasUnread(c.unread) || c.lastDirection === "inbound");
    if (chFilter === "reply") l = l.filter((c) => conversationHasUnread(c.unread) || c.lastDirection === "inbound");
    if (chFilter === "owners") l = l.filter((c) => c.kind === "owner");
    if (chFilter === "drivers") l = l.filter((c) => c.kind !== "owner");
    if (chFilter === "sms" || chFilter === "email") l = l.filter((c) => c.lastChannel === chFilter && c.lastKind !== "in_app");
    const q = query.trim().toLowerCase();
    if (q) l = l.filter((c) => c.name.toLowerCase().includes(q) || c.lastBody.toLowerCase().includes(q));
    return l;
  }, [convs, filter, query, chFilter]);

  async function submitOwner() {
    const pid = partnerIdFromKey(applicationId);
    if (!pid || !body.trim() || sending) return;
    setSending(true);
    try {
      const r = await sendOwner({ data: { partnerId: pid, body } });
      if (r.ok) { setBody(""); toast.success("Message Sent"); } else toast.error(r.error);
      await loadThread(ownerConversationKey(pid));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Message was not sent");
    } finally {
      setSending(false);
    }
  }

  async function submit() {
    if (!thread || !body.trim() || sending) return;
    const dncEntry = dncLookup({ applicationId: thread.person.applicationId, phone: thread.person.phone, email: thread.person.email });
    if (dncEntry && !(await confirmContact({ applicationId: thread.person.applicationId, phone: thread.person.phone, email: thread.person.email }, channel === "email" ? "Send An Email" : "Send A Text"))) return;
    setSending(true);
    try {
      const r = await send({ data: { dncAcknowledged: dncEntry ? true : undefined, applicationId: thread.person.applicationId, channel, body: body.trim(), subject: channel === "email" ? subject.trim() || undefined : undefined, fromId: channel === "sms" && fromId ? fromId : undefined } });
      if (r.ok) { setBody(""); setSubject(""); toast.success(channel === "email" ? "Email Sent" : "Text Sent"); }
      else if (r.state === "test_mode") { setBody(""); toast(r.error ?? "Test Mode: text logged, not sent."); }
      else toast.error(r.error ?? "Message was not sent");
      await loadThread(thread.person.applicationId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Message was not sent");
    } finally {
      setSending(false);
    }
  }

  if (!open) return null;
  const person = thread?.person;
  const chAvail = person ? (channel === "email" ? person.email_channel : person.sms_channel) : null;
  const noChannel = person && !person.email_channel.available && !person.sms_channel.available;

  const ownerPeople: ChatPerson[] = ownerThread ? [{ id: ownerKey ?? "owner", name: ownerThread.owner.name, role: "Owner" }, { id: "real-rentals-team", name: "Real Rentals Team", role: "Team" }] : [];
  const ownerMsgs: ChatMessage[] = (ownerThread?.messages ?? []).map((m) => ({
    id: m.id, body: m.body, subject: m.subject, at: m.createdAt,
    mine: m.direction !== "inbound",
    author: m.direction === "inbound" ? ownerThread!.owner.name.split(" ")[0] : "Real Rentals",
    channelLabel: channelLabelFor(m.channel, m.kind),
  }));
  const personMsgs: ChatMessage[] = (thread?.messages ?? []).map((m) => {
    const out = m.direction !== "inbound";
    const Icon = CH_ICON[m.channel] ?? MessageSquare;
    const bad = !!m.deliveryState && ["failed", "bounced", "complained", "skipped"].includes(m.deliveryState);
    return {
      id: m.id, body: m.body, subject: m.subject, at: m.createdAt, mine: out,
      author: out ? "You" : (person?.name.split(" ")[0] ?? ""),
      channelLabel: CH_LABEL[m.channel], channelIcon: <Icon className="w-3 h-3" />,
      status: out && m.deliveryState ? { text: STATE_LABEL[m.deliveryState] ?? m.deliveryState, bad } : null,
      error: bad ? m.deliveryError : null,
    };
  });
  const ownerCenter = (
    <>
      <ChatThreadHeader
        people={ownerPeople.length ? ownerPeople : [{ id: ownerKey ?? "owner", name: "Owner" }]}
        title={ownerThread?.owner.name ?? (loadingThread ? "Loading…" : "Owner")}
        subtitle="Owner · In App Only"
        onBack={() => { onSelect(null); setMobile("list"); }}
        onInfo={() => { setShowInfo((v) => !v); setMobile("info"); }}
        infoOpen={showInfo}
      />
      <ChatBanner>In-app messages show in the Owner Portal. No email or text is sent.</ChatBanner>
      <ChatThreadMessages
        messages={ownerMsgs}
        endRef={endRef}
        empty="No messages with this Owner yet. Write the first one below."
        onReply={(m) => setBody((b) => quoteForReply(m.body, m.author) + b)}
      />
      <ChatComposer
        value={body}
        onChange={setBody}
        onSend={() => void submitOwner()}
        sending={sending}
        disabled={!ownerThread}
        placeholder="Write a reply"
        maxLength={2000}
      />
    </>
  );
  const listPane = (
    <aside className={`${mobile === "list" ? "flex" : "hidden"} md:flex flex-col min-h-0 border-r border-[#EDEDF0] bg-white`}>
      <div className="px-4 md:px-3 pt-4 pb-3 border-b border-[#EDEDF0]">
        <div className="flex items-center gap-1">
          <h2 className="text-[17px] font-semibold text-[#111114] mr-auto">Messages</h2>
          <button aria-label="Search Conversations" title="Search" onClick={() => setSearchOpen((v) => !v)}
            className="w-9 h-9 grid place-items-center rounded-lg text-[#55555E] hover:bg-[#F4F4F6]"><Search className="w-[18px] h-[18px]" /></button>
          <button aria-label="Mark All As Read" title="Mark All as Read" disabled={!convs?.some((c) => conversationHasUnread(c.unread))}
            onClick={async () => { for (const c of convs ?? []) if (conversationHasUnread(c.unread)) { const pid = partnerIdFromKey(c.applicationId); if (pid) await markOwnerRead({ data: { partnerId: pid } }); else await markRead({ data: { applicationId: c.applicationId } }); } void loadList(); }}
            className="w-9 h-9 grid place-items-center rounded-lg text-[#55555E] hover:bg-[#F4F4F6] disabled:text-[#C4C4CB] disabled:hover:bg-transparent"><CheckCheck className="w-[18px] h-[18px]" /></button>
          <button aria-label="New Message" title="New Message"
            onClick={() => { setComposing(true); setPeopleQ(""); onSelect(null); setMobile("thread"); }}
            className="w-9 h-9 grid place-items-center rounded-lg text-[#55555E] hover:bg-[#F4F4F6]"><SquarePen className="w-[18px] h-[18px]" /></button>
        </div>
        {searchOpen && (
          <div className="relative mt-3">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#9A9AA3]" />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search conversations" aria-label="Search Conversations Text"
              className="w-full h-10 pl-9 pr-3 text-[13px] rounded-lg bg-white border border-[#E4E4E8] focus:outline-none focus:border-[#C4C4CB]" />
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <ChatFilterSelect label="Filter Conversations" value={filter} options={VIEW_OPTIONS} onChange={(v) => setFilter(v as Filter)} />
          <ChatFilterSelect label="Labels" value={chFilter} options={LABEL_OPTIONS} onChange={(v) => setChFilter(v as LabelFilter)} />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {convs === null ? (
          <div className="p-6 text-[12px] text-[#9A9AA3]">Loading…</div>
        ) : shown.length === 0 ? (
          <div className="p-8 text-center text-[#9A9AA3]">
            <MessageSquare className="w-6 h-6 mx-auto mb-2 opacity-40" />
            <p className="text-[13px] text-[#55555E] font-medium">{convs.length === 0 ? "No conversations yet" : "Nothing matches"}</p>
            {convs.length === 0 && <p className="text-[12px] mt-1">Start one with New Message.</p>}
          </div>
        ) : (
          <ul>
            {shown.map((c) => {
              const Icon = CH_ICON[c.lastChannel] ?? MessageSquare;
              const isOwner = c.kind === "owner";
              const needsReply = conversationHasUnread(c.unread) || c.lastDirection === "inbound";
              return (
                <ChatConversationRow
                  key={c.applicationId}
                  id={c.applicationId}
                  name={c.name}
                  at={c.lastAt}
                  preview={c.lastBody}
                  unread={conversationHasUnread(c.unread)}
                  active={c.applicationId === applicationId}
                  badge={isOwner ? null : <DncBadge entry={dncLookup({ applicationId: c.applicationId })} />}
                  label={isOwner ? { text: "Owner", tone: "blue" } : needsReply ? { text: "Needs Reply", tone: "amber" } : null}
                  meta={<span className="inline-flex items-center gap-1"><Icon className="w-3 h-3" />{c.lastKind === "in_app" ? "In App" : CH_LABEL[c.lastChannel] ?? "Message"}</span>}
                  onClick={() => onSelect(c.applicationId)}
                />
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );


  const centerPane = (
    <section className={`${mobile === "thread" ? "flex" : "hidden"} md:flex flex-col min-h-0 bg-white`}>
      {composing && !applicationId ? (
        <div className="flex-1 flex flex-col min-h-0">
          <header className="flex items-center gap-2 px-4 h-14 border-b border-[#EDEDF0] bg-white">
            <button aria-label="Back" onClick={() => { setComposing(false); setMobile("list"); }} className="md:hidden w-11 h-11 -ml-2 grid place-items-center rounded-lg"><ArrowLeft className="w-5 h-5" /></button>
            <div className="text-[14px] font-semibold">New Message</div>
          </header>
          <div className="p-4">
            <label className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold">To</label>
            <input autoFocus value={peopleQ} onChange={(e) => setPeopleQ(e.target.value)} placeholder="Search drivers and applicants by name, email or phone"
              className="mt-1 w-full h-11 px-3 text-[14px] rounded-lg bg-white border border-[#EDEDF0] focus:outline-none focus:border-[#C4C4CB]" />
            <ul className="mt-2 rounded-lg bg-white border border-[#EDEDF0] divide-y divide-[#F4F4F6] empty:hidden">
              {people.map((p) => (
                <li key={p.id}>
                  <button onClick={() => { setComposing(false); onSelect(p.id); }} className="w-full text-left px-3 py-2.5 min-h-[48px] hover:bg-[#FAFAFB] flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-[#F4F4F6] text-[#55555E] grid place-items-center text-[11px] font-semibold">{initials(p.name)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium truncate">{p.name}</div>
                      <div className="text-[11px] text-[#9A9AA3]">{[p.status, p.hasEmail ? "Email" : null, p.hasPhone ? "Phone" : null].filter(Boolean).join(" · ")}</div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            {owners.length > 0 && (
              <>
                <div className="mt-4 text-[11px] tracking-wider text-[#9A9AA3] font-semibold">Owners</div>
                <ul className="mt-1 rounded-lg bg-white border border-[#EDEDF0] divide-y divide-[#F4F4F6]">
                  {owners.map((o) => (
                    <li key={o.id}>
                      <button onClick={() => { setComposing(false); onSelect(o.key); }} className="w-full text-left px-3 py-2.5 min-h-[48px] hover:bg-[#FAFAFB] flex items-center gap-3">
                        <ChatAvatar name={o.name} id={o.key} size={32} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-medium truncate">{o.name}</div>
                          <div className="text-[11px] text-[#9A9AA3]">Owner · In App</div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {peopleQ.trim().length >= 2 && people.length === 0 && <p className="mt-3 text-[12px] text-[#9A9AA3]">No matching drivers or applicants.</p>}
          </div>
        </div>
      ) : ownerKey ? ownerCenter : !applicationId ? (
        <div className="flex-1 grid place-items-center text-[13px] text-[#9A9AA3]">Select a conversation or start a new one.</div>
      ) : (
        <>
          <header className="flex items-center gap-3 px-4 h-[72px] border-b border-[#EDEDF0] bg-white shrink-0">
            <button aria-label="Back To Conversations" onClick={() => { onSelect(null); setMobile("list"); }} className="md:hidden w-11 h-11 -ml-2 grid place-items-center rounded-lg"><ArrowLeft className="w-5 h-5" /></button>
            <Avatar name={person?.name ?? "?"} id={applicationId} size={34} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[17px] font-semibold truncate text-[#111114]">
                  {person?.name ?? (loadingThread ? "Loading…" : "Conversation")}
                </span>
                <DncBadge entry={applicationId ? dncLookup({ applicationId, phone: person?.phone, email: person?.email }) : null} />
              </div>
              <div className="text-[12px] text-[#77777F] truncate ">{formatStatusLabel(person?.status ?? "")}</div>
            </div>
            <button aria-label="Conversation Info" onClick={() => { setShowInfo((v) => !v); setMobile("info"); }}
              title="Conversation Info"
              className="w-10 h-10 grid place-items-center rounded-lg border border-[#E4E4E8] text-[#55555E] hover:bg-[#F4F4F6]"><Info className="w-5 h-5" /></button>
          </header>
          {/* Rental context (plan upgrade 12): every thread shows the rental and vehicle it is about, like a Turo trip thread. */}
          {thread?.rental ? <RentalContextStrip rental={thread.rental} /> : null}
          {loadingThread && !thread ? (
            <div className="flex-1 px-6 py-4 text-[12px] text-[#9A9AA3]">Loading…</div>
          ) : !thread ? (
            <div className="flex-1 grid place-items-center text-center px-6 text-[13px] text-[#9A9AA3]">
              <div>
                <p className="font-medium text-[#55555E]">Could Not Open This Conversation</p>
                <p className="mt-1">Try New Message, or open the driver record and message from there.</p>
                <button
                  type="button"
                  onClick={() => { setComposing(true); onSelect(null); setMobile("thread"); }}
                  className="mt-4 inline-flex h-9 items-center rounded-lg bg-[#111114] px-4 text-[13px] font-medium text-white"
                >
                  New Message
                </button>
              </div>
            </div>
          ) : (
            <ChatThreadMessages
              messages={personMsgs}
              endRef={endRef}
              empty={`No messages with ${person?.name ?? "this person"} yet. Write the first one below.`}
              onReply={(m) => setBody((b) => quoteForReply(m.body, m.author) + b)}
            />
          )}
          {person && (
            <footer className="shrink-0 border-t border-[#EDEDF0] bg-white p-4 pb-[max(16px,env(safe-area-inset-bottom))]">
              {noChannel ? (
                <p className="text-[12px] text-[#55555E] px-1 py-2">No delivery method is available for this person right now. {person.email_channel.reason} {person.sms_channel.reason}</p>
              ) : (
                <>
                  {!chAvail?.available && <p className="text-[11px] text-[#9A9AA3] mb-2">{chAvail?.reason}</p>}
                  <div className="rounded-xl border border-[#E4E4E8] bg-white focus-within:border-[#C4C4CB]">
                    {channel === "email" && chAvail?.available && (
                      <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject — defaults to “A message from REAL RENTALS”"
                        className="w-full h-10 px-4 text-[14px] bg-transparent border-b border-[#F0F0F2] focus:outline-none" />
                    )}
                    <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} disabled={!chAvail?.available}
                      placeholder={chAvail?.available ? "Write a reply" : "Choose an available delivery method"}
                      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit(); }}
                      className="w-full min-h-[64px] max-h-48 px-4 py-3 text-[14px] bg-transparent focus:outline-none resize-none" />
                    <div className="flex items-center gap-1 px-3 pb-3">
                      {(["email", "sms"] as const).map((c) => {
                        const a = c === "email" ? person.email_channel : person.sms_channel;
                        return (
                          <button key={c} disabled={!a.available} onClick={() => setChannel(c)} title={a.available ? a.address ?? "" : a.reason ?? ""}
                            aria-label={`Send via ${c === "email" ? "Email" : "Text"}`}
                            className={`h-8 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 ${channel === c && a.available ? "bg-[#F4F4F6] text-[#111114]" : a.available ? "text-[#55555E] hover:bg-[#F4F4F6]" : "text-[#C4C4CB] cursor-not-allowed"}`}>
                            {c === "email" ? <Mail className="w-4 h-4" /> : <MessageSquare className="w-4 h-4" />}{c === "email" ? "Email" : "Text"}
                          </button>
                        );
                      })}
                      {channel === "sms" && chAvail?.available && person.smsSenders.length > 1 && (
                        <label className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-[#55555E]" data-testid="sms-send-from">
                          Send From
                          <AppSelect value={fromId ?? person.smsSenders[0].id} onChange={(e) => setFromId(e.target.value)} disabled={sending}
                            aria-label="Send From" className="h-8 rounded-lg border border-[#E4E4E8] bg-white px-2 text-[12px] text-[#111114] focus:outline-none focus:border-[#C4C4CB]">
                            {person.smsSenders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                          </AppSelect>
                        </label>
                      )}
                      <button onClick={() => void submit()} disabled={sending || !body.trim() || !chAvail?.available || (channel === "sms" && body.length > 1600)}
                        className={`${channel === "sms" && chAvail?.available && person.smsSenders.length > 1 ? "ml-2" : "ml-auto"} h-9 px-4 rounded-lg bg-[#F59E0B] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#E08E06] disabled:opacity-40`}>
                        {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send
                      </button>
                    </div>
                  </div>
                  {channel === "sms" && body.length > 0 && (
                    <p className={`mt-1.5 text-[11px] ${body.length > 1600 ? "text-[#D70015]" : "text-[#9A9AA3]"}`}>{body.length} characters · {body.length <= 160 ? 1 : Math.ceil(body.length / 153)} text segment{body.length > 160 ? "s" : ""}{body.length > 1600 ? " · Limit is 1600" : ""}</p>
                  )}
                  {channel === "sms" && chAvail?.available && person.smsNote && <p className="mt-1.5 text-[10px] text-[#9A9AA3]" data-testid="sms-sender-note">{person.smsNote}</p>}
                  {!person.sms_channel.available && person.sms_channel.reason && channel === "email" && (
                    <p className="mt-1.5 text-[11px] text-[#9A9AA3]">Text unavailable: {person.sms_channel.reason}</p>
                  )}
                  {channel === "email" && chAvail?.available && <p className="mt-1.5 text-[10px] text-[#9A9AA3]">Sent from Team@DriveReal.com. Replies arrive in the Team@ mailbox, not here.</p>}
                </>
              )}
            </footer>
          )}
        </>
      )}
    </section>
  );

  const ownerSide = ownerKey && ownerThread ? (
    <aside className={`${mobile === "info" ? "flex" : "hidden"} md:hidden ${showInfo ? "xl:flex" : ""} flex-col min-h-0 border-l border-[#EDEDF0] bg-white overflow-y-auto`}>
      <ChatContextPanel
        people={ownerPeople}
        messages={ownerMsgs}
        onBack={() => setMobile("thread")}
        extraTabs={[{
          id: "details",
          label: "Details",
          content: (
            <div data-testid="owner-details">
              <div className="p-5 text-center border-b border-[#EDEDF0]">
                <div className="mx-auto w-fit"><ChatAvatar name={ownerThread.owner.name} id={ownerKey} size={56} /></div>
                <div className="mt-2 text-[15px] font-semibold">{ownerThread.owner.name}</div>
                <div className="text-[12px] text-[#9A9AA3]">Owner · {formatStatusLabel(ownerThread.owner.status ?? "")}</div>
                <Link to="/admin" search={{ tab: "partners" } as any} onClick={onClose}
                  className="mt-3 inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-[#EDEDF0] text-[12px] font-medium hover:bg-[#FAFAFB]">
                  View Owners <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>
              <dl className="p-5 space-y-4 text-[13px]">
                {ownerThread.owner.businessName && <div><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold">Business</dt><dd className="mt-0.5">{ownerThread.owner.businessName}</dd></div>}
                <div><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold flex items-center gap-1.5"><Mail className="w-3 h-3" /> Email</dt><dd className="mt-0.5 break-all">{ownerThread.owner.email ?? "None"}</dd></div>
                <div><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold">Portal Login</dt><dd className="mt-0.5">{ownerThread.owner.hasLogin ? "Yes" : "Not Yet"}</dd></div>
              </dl>
            </div>
          ),
        }]}
      />
    </aside>
  ) : null;

  const infoPane = ownerKey ? ownerSide : person && applicationId ? (
    <aside className={`${mobile === "info" ? "flex" : "hidden"} md:hidden ${showInfo ? "xl:flex" : ""} flex-col min-h-0 border-l border-[#EDEDF0] bg-white overflow-y-auto`}>
      <div className="flex items-center gap-2 px-4 h-14 border-b border-[#EDEDF0] md:hidden">
        <button aria-label="Back To Conversation" onClick={() => setMobile("thread")} className="w-11 h-11 -ml-2 grid place-items-center rounded-lg"><ArrowLeft className="w-5 h-5" /></button>
        <div className="text-[14px] font-semibold">Info</div>
      </div>
      <div className="hidden md:flex items-center gap-1 px-3 h-14 border-b border-[#EDEDF0]">
        {(thread?.rental ? (["details", "rental"] as const) : (["details"] as const)).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`h-8 px-2.5 rounded-lg text-[13px] inline-flex items-center ${tab === t || !thread?.rental ? "bg-[#F4F4F6] font-semibold text-[#111114]" : "text-[#55555E] hover:bg-[#F4F4F6]"}`}>
            {t === "details" ? "Details" : "Rental"}
          </button>
        ))}
      </div>
      {thread?.rental && (
        <div className="md:hidden flex gap-1 px-3 py-2 border-b border-[#EDEDF0]">
          {(["details", "rental"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`h-9 px-3 rounded-lg text-[13px] ${tab === t ? "bg-[#F4F4F6] font-semibold" : "text-[#55555E]"}`}>{t === "details" ? "Details" : "Rental"}</button>
          ))}
        </div>
      )}
      {tab === "rental" && thread?.rental ? (
        <dl className="p-5 space-y-4 text-[13px]">
          {([
            ["Status", <span className="">{formatStatusLabel(thread.rental.status)}</span>],
            ["Vehicle", thread.rental.vehicle ?? "—"],
            ["Unit", thread.rental.unitNumber ?? "—"],
            ["Start", thread.rental.start ? fmtDate(thread.rental.start + "T00:00") : "—"],
            ["Expected Return", thread.rental.end ? fmtDate(thread.rental.end + "T00:00") : "—"],
            ["Weekly Rate", thread.rental.weeklyRate == null ? "Not Set" : `$${thread.rental.weeklyRate.toLocaleString()}`],
            ...(thread.rental.balanceDue != null ? [["Balance Due", `$${thread.rental.balanceDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}`] as const] : []),
          ] as const).map(([k, v]) => (
            <div key={k as string}><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold">{k}</dt><dd className="mt-0.5">{v}</dd></div>
          ))}
        </dl>
      ) : (<>
      <div className="p-5 text-center border-b border-[#EDEDF0]">
        <div className="mx-auto w-fit"><Avatar name={person.name} id={person.applicationId} size={56} /></div>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[15px] font-semibold">{person.name}<DncBadge entry={dncLookup({ applicationId: person.applicationId, phone: person.phone, email: person.email })} /></div>
        <div className="text-[12px] text-[#9A9AA3] ">{formatStatusLabel(person.status ?? "—")}</div>
        <Link to="/admin" search={{ tab: "drivers", id: person.applicationId }} onClick={onClose}
          className="mt-3 inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-[#EDEDF0] text-[12px] font-medium hover:bg-[#FAFAFB]">
          {person.kind === "driver" ? "View Driver" : "View Applicant"} <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>
      <dl className="p-5 space-y-4 text-[13px]">
        <div><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold flex items-center gap-1.5"><Phone className="w-3 h-3" /> Phone</dt><dd className="mt-0.5">{person.phone ?? "—"}</dd><dd className="text-[11px] text-[#9A9AA3]">{person.sms_channel.available ? "Text available" : person.sms_channel.reason}</dd>{person.phone && <dd className="text-[11px] text-[#9A9AA3]">Text consent: {person.smsOptedOut ? "Opted out" : person.smsConsent ? "Yes" : "Not given"}</dd>}</div>
        <div><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold flex items-center gap-1.5"><Mail className="w-3 h-3" /> Email</dt><dd className="mt-0.5 break-all">{person.email ?? "—"}</dd><dd className="text-[11px] text-[#9A9AA3]">{person.email_channel.available ? "Email available" : person.email_channel.reason}</dd></div>
        <div><dt className="text-[11px] tracking-wider text-[#9A9AA3] font-semibold flex items-center gap-1.5"><Car className="w-3 h-3" /> Vehicle</dt><dd className="mt-0.5">{person.vehicle ?? "None assigned"}</dd></div>
      </dl>
      </>)}
    </aside>
  ) : null;

  return (
    <div role="dialog" aria-modal="true" aria-label="Messages" className="fixed inset-0 z-50 flex flex-col bg-[#0B0B0D]">
      {/* Dark band above the window; the close button lives here, outside the modal. */}
      <div className="shrink-0 h-12 md:h-14 flex items-center justify-end px-3 md:px-5" onClick={onClose}>
        <button aria-label="Close Messages" onClick={onClose}
          className="w-11 h-11 grid place-items-center rounded-full text-white/80 hover:text-white hover:bg-white/10">
          <X className="w-6 h-6" />
        </button>
      </div>
      <div className="flex-1 min-h-0">
        <div className="h-full min-h-0 rounded-t-2xl overflow-hidden bg-white shadow-2xl flex flex-col">
          <div className={`flex-1 min-h-0 grid grid-cols-1 ${infoPane && showInfo ? "md:grid-cols-[300px_1fr] xl:grid-cols-[320px_1fr_300px]" : "md:grid-cols-[300px_1fr] xl:grid-cols-[320px_1fr]"}`}>
            {listPane}
            {centerPane}
            {infoPane}
          </div>
        </div>
      </div>
    </div>
  );
}
