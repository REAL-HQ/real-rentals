import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, Mail, MessageSquare, MessagesSquare } from "lucide-react";
import { toast } from "sonner";
import {
  ChatBanner, ChatComposer, ChatContextPanel, ChatConversationRow, ChatFilterSelect, ChatInboxShell, ChatListEmpty,
  ChatListHeader, ChatPickPrompt, ChatThreadHeader, ChatThreadMessages, quoteForReply, type ChatMessage, type ChatPerson, type MobilePane,
} from "@/components/inbox/ChatInbox";
import { useFeedSeen } from "@/components/portal/use-feed-seen";
import { useViewAsServerFn, useViewOnly } from "@/components/portal/view-as-context";
import type { PartnerInbox as PartnerInboxData } from "@/lib/partner-inbox";
import { sendMyOwnerMessage } from "@/lib/owner-messages.functions";
import type { PartnerPortalTab } from "@/lib/partner-portal-nav";
import { isUnseen, portalDate, type PortalFeedItem } from "@/lib/portal-topbar";

/**
 * Owner Portal Inbox: a chat with the Real Rentals team plus the Owner's
 * alerts, on the shared chat inbox. Messages the Owner writes stay in the
 * portal (one in-app row); nothing is emailed or texted. In View As and in
 * previews the composer is off and the page is View Only.
 */
const TEAM_ID = "real-rentals-team";
const VIEWS = [
  { value: "messages", label: "Messages" },
  { value: "alerts", label: "Alerts" },
] as const;

export function PartnerInboxPage({ userKey, inbox, loading, failed, alerts, onGo, readOnly = false, onRefresh }: {
  userKey: string;
  inbox: PartnerInboxData | undefined;
  loading: boolean;
  failed: boolean;
  alerts: readonly PortalFeedItem[];
  onGo: (tab: PartnerPortalTab) => void;
  readOnly?: boolean;
  onRefresh?: () => void;
}) {
  const viewOnly = useViewOnly() || readOnly;
  const send = useViewAsServerFn(sendMyOwnerMessage);
  const [seenAt, markSeen] = useFeedSeen("partner", "inbox", userKey);
  const [openedWith] = useState(seenAt);
  useEffect(() => { markSeen(); }, [markSeen]);
  const [view, setView] = useState<"messages" | "alerts">("messages");
  const [active, setActive] = useState<string | null>(null);
  const [mobile, setMobile] = useState<MobilePane>("list");
  const [sideOpen, setSideOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [local, setLocal] = useState<ChatMessage[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Light refresh so a team reply shows up without reloading.
  useEffect(() => {
    if (!onRefresh || viewOnly) return;
    const t = setInterval(onRefresh, 30_000);
    return () => clearInterval(t);
  }, [onRefresh, viewOnly]);

  const unavailable = failed || inbox?.unavailable;
  const messages: ChatMessage[] = useMemo(() => {
    const rows = [...(inbox?.messages ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const known = new Set(rows.map((m) => m.id));
    const mapped: ChatMessage[] = rows.map((m) => ({
      id: m.id,
      body: m.body,
      subject: m.subject,
      at: m.at,
      mine: m.from === "You",
      author: m.from === "You" ? "You" : "Real Rentals",
      channelLabel: m.inApp ? "In App" : m.channel === "sms" ? "Text" : m.channel === "email" ? "Email" : "Update",
      channelIcon: m.channel === "sms" ? <MessageSquare className="h-3 w-3" /> : m.channel === "email" ? <Mail className="h-3 w-3" /> : null,
    }));
    return [...mapped, ...local.filter((m) => !known.has(m.id))];
  }, [inbox, local]);
  const last = messages[messages.length - 1];
  const [teamOpened, setTeamOpened] = useState(false);
  const teamUnread = !teamOpened && messages.some((m) => !m.mine && Date.parse(m.at) > openedWith);
  const people: ChatPerson[] = [
    { id: TEAM_ID, name: "Real Rentals Team", role: "Owner Support" },
    { id: `owner-${userKey}`, name: "You", role: "Owner" },
  ];

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length, active]);

  const q = query.trim().toLowerCase();
  const alertRows = alerts.filter((a) => !q || a.title.toLowerCase().includes(q) || (a.body ?? "").toLowerCase().includes(q)).slice(0, 25);
  const teamMatches = !q || "real rentals team".includes(q) || messages.some((m) => m.body.toLowerCase().includes(q));
  const activeAlert = active?.startsWith("alert:") ? alerts.find((a) => `alert:${a.id}` === active) ?? null : null;

  function open(id: string) {
    if (id === TEAM_ID) setTeamOpened(true);
    setActive(id);
    setMobile("thread");
  }

  async function submit() {
    if (viewOnly || sending || !draft.trim()) return;
    setSending(true);
    try {
      const r = await send({ data: { body: draft } });
      if (r.ok) {
        setLocal((l) => [...l, { id: r.id, body: draft.trim(), at: r.at, mine: true, author: "You", channelLabel: "In App" }]);
        setDraft("");
        onRefresh?.();
      } else toast.error(r.error);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Message was not sent");
    } finally {
      setSending(false);
    }
  }

  const list = (
    <>
      <ChatListHeader
        searchOpen={searchOpen}
        onToggleSearch={() => setSearchOpen((o) => { if (o) setQuery(""); return !o; })}
        query={query}
        onQuery={setQuery}
        filters={<ChatFilterSelect label="Inbox View" value={view} options={VIEWS} onChange={(v) => { setView(v as typeof view); setActive(null); setMobile("list"); }} />}
      />
      <div className="flex-1 overflow-y-auto">
        {view === "messages" ? (
          loading ? <ChatListEmpty title="Loading..." /> : unavailable ? <ChatListEmpty title="Messages Are Not Available Right Now" /> : !teamMatches ? <ChatListEmpty title="Nothing Matches" /> : (
            <ul>
              <ChatConversationRow
                id={TEAM_ID}
                name="Real Rentals Team"
                at={last?.at ?? ""}
                preview={last ? `${last.mine ? "You: " : ""}${last.subject ?? last.body.split("\n")[0]}` : "Message our team any time."}
                unread={teamUnread}
                active={active === TEAM_ID}
                label={last && last.mine ? { text: "Sent", tone: "neutral" } : teamUnread ? { text: "New", tone: "amber" } : null}
                onClick={() => open(TEAM_ID)}
              />
            </ul>
          )
        ) : alertRows.length === 0 ? (
          <ChatListEmpty title="No Recent Activity" />
        ) : (
          <ul>
            {alertRows.map((a) => (
              <ChatConversationRow
                key={a.id}
                id={`alert:${a.id}`}
                name={a.title}
                at={a.at ?? ""}
                preview={a.body ?? (a.at ? portalDate(a.at) : "")}
                unread={Boolean(a.action) || isUnseen(a, openedWith)}
                active={active === `alert:${a.id}`}
                label={a.action ? { text: "Action", tone: "red" } : { text: "Alert", tone: "blue" }}
                avatar={<div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#F4F4F6] text-[#55555E]"><Bell className="h-4 w-4" /></div>}
                onClick={() => open(`alert:${a.id}`)}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  );

  const thread = activeAlert ? (
    <>
      <ChatThreadHeader people={[{ id: TEAM_ID, name: "Real Rentals" }]} title={activeAlert.title} subtitle={activeAlert.at ? portalDate(activeAlert.at) : "Alert"} onBack={() => { setActive(null); setMobile("list"); }} />
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-xl rounded-2xl border border-[#EDEDF0] bg-[#F6F6F8] px-4 py-3 text-[14px] text-[#111114]">
          <div className="font-semibold">{activeAlert.title}</div>
          {activeAlert.body && <div className="mt-1 whitespace-pre-wrap text-[#33333A]">{activeAlert.body}</div>}
        </div>
        {activeAlert.tab && activeAlert.tab !== "inbox" && (
          <button type="button" onClick={() => onGo(activeAlert.tab as PartnerPortalTab)} className="mt-4 inline-flex h-9 items-center rounded-lg bg-[#111114] px-4 text-[13px] font-medium text-white">
            Open
          </button>
        )}
      </div>
    </>
  ) : active === TEAM_ID ? (
    <>
      <ChatThreadHeader
        people={people}
        title="Real Rentals Team"
        onBack={() => { setActive(null); setMobile("list"); }}
        onInfo={() => { setSideOpen((v) => !v); setMobile("info"); }}
        infoOpen={sideOpen}
      />
      {viewOnly && <ChatBanner tone="amber">View Only: sending is off in this preview.</ChatBanner>}
      <ChatThreadMessages
        messages={messages}
        endRef={endRef}
        empty={<div><MessagesSquare className="mx-auto mb-2 h-6 w-6 opacity-40" />No messages yet. Write to our team below.</div>}
        onReply={viewOnly ? null : (m) => { setDraft((d) => quoteForReply(m.body, m.author) + d); textRef.current?.focus(); }}
      />
      <ChatComposer
        value={draft}
        onChange={setDraft}
        onSend={() => void submit()}
        sending={sending}
        disabled={viewOnly}
        placeholder={viewOnly ? "View Only" : "Write a message"}
        textareaRef={textRef}
        maxLength={2000}
        accent="dark"
        below={<p className="mt-1.5 text-[11px] text-[#9A9AA3]">Messages stay in your portal. Our team replies here.</p>}
      />
    </>
  ) : (
    <ChatPickPrompt>{view === "alerts" ? "Select an alert to see the details." : "Select a conversation to read and reply."}</ChatPickPrompt>
  );

  const side = active === TEAM_ID ? (
    <ChatContextPanel people={people} messages={messages} onBack={() => setMobile("thread")} />
  ) : null;

  return (
    <div data-testid="partner-inbox" className="overflow-hidden rounded-2xl border border-[#EDEDF0] bg-white shadow-sm">
      <ChatInboxShell
        testId="partner-inbox-chat"
        mobile={mobile}
        list={list}
        thread={thread}
        side={side}
        sideOpen={sideOpen}
        className="h-[calc(100dvh-220px)] min-h-[520px]"
      />
      <span className="sr-only" data-testid="partner-inbox-messages">{messages.length} Messages</span>
      <span className="sr-only" data-testid="partner-inbox-alerts">{alerts.length} Alerts</span>
    </div>
  );
}

