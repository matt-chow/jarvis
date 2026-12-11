/**
 * Typed client for the Directory Worker API (`/api/v1`).
 * The browser authenticates with the HttpOnly session cookie (same origin);
 * native clients can pass a device token instead.
 */
import type { NewRule, Rule, RulePatch } from "./automations";
import type { ImportKind, ImportReport } from "./backup";
import type { BlockPatch, NewBlock, TimeBlock } from "./blocks";
import type { BudgetData, Entity as BudgetEntity, Imported, Inputs as BudgetInputs, Records as BudgetRecords, Template as BudgetTemplate, Transaction as BudgetTransaction, TransactionInput } from "./budget";
import type { Category, CategoryListing, CategoryPatch, NewCategory } from "./categories";
import type { CalendarEvent, EventPatch, NewEvent, SplitRequest, SplitResult } from "./calendar";
import type { ClientError, ErrorReport } from "./errors";
import type { FileEntry, Listing, Usage } from "./files";
import { HISTORY_DAYS, type Habit, type HabitPatch, type HabitView, type NewHabit } from "./habits";
import type { InboxItem, Triaged, TriageTarget } from "./inbox";
import type { ListenChange, ListenState } from "./listen";
import type { Message, MessagePage, NewMessage, Unread } from "./messages";
import type { JournalEntry, JournalSummary, PutJournal } from "./journal";
import type { LibraryItem, Progress, ProgressPatch } from "./library";
import type { EntityRef, Linked } from "./links";
import type { MusicLibrary, Playlist } from "./music";
import type { Note, NotePatch, NoteSummary } from "./notes";
import type { Device, HistoryItem as NotificationHistoryItem, PushConfig } from "./notifications";
import type { Preferences, PreferencesPatch } from "./preferences";
import type { NewProject, Project, ProjectPatch } from "./projects";
import type { AgendaItem, HistoryEntry, NewReminder, Reminder, ReminderList, ReminderPatch } from "./reminders";
import type { SearchHit } from "./search";
import { localDate, type NewTask, type PlanProposal, type Task, type TaskFilter, type TaskPatch } from "./tasks";
import type { AssertionJson, CreationOptionsJson, RegistrationJson, RequestOptionsJson } from "./webauthn";

export interface HealthCheck {
  name: string;
  status: "ok" | "degraded";
  detail?: string;
}

export interface HealthReport {
  status: "ok" | "degraded";
  service: string;
  version: string;
  checks: HealthCheck[];
}

export interface SessionUser {
  id: string;
  displayName: string;
}

export interface SessionState {
  authenticated: boolean;
  setupRequired: boolean;
  user?: SessionUser;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  created_at: number;
  last_used_at: number | null;
}

/** `jarvis`: a retired JARVIS-only token (D-056), refused everywhere; listed so it can be revoked. */
export type TokenScope = "full" | "jarvis";

export interface DeviceToken {
  id: string;
  name: string;
  scope: TokenScope;
  created_at: number;
  last_used_at: number | null;
}

/** A household member (D-051). `you` marks the caller. */
export interface Member {
  id: string;
  display_name: string;
  role: "owner" | "partner";
  joined_at: number;
  you: boolean;
}

export type InviteStatus = "active" | "used" | "revoked" | "expired";

/** A partner invite as listed to the owner; never carries the secret. */
export interface InviteInfo {
  id: string;
  created_at: number;
  expires_at: number;
  status: InviteStatus;
}

// ---- Together (D-052) ----
export type AssistantScope = "read" | "write";

/** One partner's connection to Claude or ChatGPT (D-055). */
export interface AssistantGrant {
  id: string;
  client_id: string;
  client_name: string;
  scopes: AssistantScope[];
  created_at: number;
  last_used_at: number | null;
}

export interface OAuthConsent {
  client_name: string;
  scopes: AssistantScope[];
  redirect_uri: string;
}

export interface OAuthApproval {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  scope: string;
  state: string;
  scopes: AssistantScope[];
}

export type ShareKind =
  | "task"
  | "event"
  | "file"
  | "budget_category"
  | "budget_transaction"
  | "budget_goal"
  | "habit"
  | "project"
  | "note"
  | "reminder"
  | "journal"
  | "inbox";
/** D-063: Private = no share row; Visible = the partner reads; Together = joint. */
export type Level = "private" | "visible" | "together";
export type ProposalAction = "share" | "unshare" | "create" | "update" | "delete" | "assign";
export type ProposalStatus = "pending" | "applying" | "accepted" | "declined" | "countered" | "withdrawn" | "stale" | "failed";

export interface Share {
  kind: ShareKind;
  item_id: string;
  owner_id: string;
  omit: string[];
  detail: "full" | "summary";
  assignee_id: string | null;
  shared_at: number;
  level: Exclude<Level, "private">;
  comments: boolean;
  completion: "single" | "each";
}

/** `PUT together/visibility`: applied now (200) or asked of the partner (202). */
export type LevelOutcome = { status: "applied"; level: Level; share: Share | null } | { status: "proposed"; proposal: Proposal };

export interface PrivacySummary {
  ran_at: number | null;
  rolled_back_at: number | null;
  /** Items made Visible by the one-time move, per kind. */
  visible: Record<string, number>;
  exceptions: { kind: ShareKind; item_id: string; level: Level; reason: string }[];
}

/** A shared item as the caller may see it: the owner's omitted fields are gone. */
export interface SharedItem extends Share {
  version: number;
  item: Record<string, unknown>;
  mine: boolean;
  /** Who has checked off a per-person joint task. */
  done_by?: string[];
}

export interface Proposal {
  id: string;
  proposer_id: string;
  recipient_id: string;
  action: ProposalAction;
  kind: ShareKind;
  item_id: string;
  owner_id: string;
  payload: { item?: Record<string, unknown>; omit?: string[]; detail?: "full" | "summary"; assignee_id?: string };
  base_version: number | null;
  status: ProposalStatus;
  counter_of: string | null;
  note: string;
  result: unknown;
  created_at: number;
  decided_at: number | null;
  decided_by: string | null;
}

export interface NewProposal {
  id?: string;
  action: ProposalAction;
  kind: ShareKind;
  item_id?: string;
  item?: Record<string, unknown>;
  omit?: string[];
  detail?: "full" | "summary";
  assignee_id?: string;
  note?: string;
}

export interface TogetherOverview {
  me: string;
  partner: string | null;
  shared: SharedItem[];
  proposals: Proposal[];
  zones: { user_id: string; timezone: string | null }[];
}

/** Shared expenses, settlements, and the balance (D-053). Positive: the partner owes you. */
export interface Settlement {
  id: string;
  from_id: string;
  to_id: string;
  amount: number;
  date: string;
  note: string;
  created_at: number;
}

export interface Ledger {
  balance: number;
  splits: { item_id: string; paid_by: string; amount: number; split: number; date: string }[];
  settlements: Settlement[];
}

/** A busy interval (UTC ms); the partner's carry no titles. */
export interface Busy {
  start: number;
  end: number;
  all_day: boolean;
}

/** Date Jar ideas and timeline memories (D-063, M6). An invitation never books time. */
export interface JarItem {
  id: string;
  kind: "idea" | "memory";
  title: string;
  note: string;
  date: string | null;
  status: "open" | "invited" | "yes" | "later" | "done";
  invited_by: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export type JarStep =
  | { action: "invite"; date: string }
  | { action: "yes" | "later" | "reopen" }
  | { action: "done"; date?: string }
  | { action: "edit"; title: string; note: string };

/** Our Rhythm (D-063): recurring time together, never a booking; `day` 0 = Monday. */
export interface Rhythm {
  slots: { day: number; start: string; end: string; label: string }[];
  paused_until: string | null;
}

/** A time both partners are free, with each partner's local start. */
export interface Slot {
  start: number;
  end: number;
  local: { zone: string; date: string; time: string }[];
}

/** Fired when the server turned a write into a proposal for the partner. */
export const PROPOSED_EVENT = "directory:proposed";
export interface ProposedDetail {
  id: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    /** Parsed JSON error body (e.g. the current note on a 409 conflict). */
    readonly body?: unknown,
  ) {
    super(`${status} ${code}`);
  }
}

type Fetch = typeof fetch;

/** Empty = same origin. Native clients can point this at the deployed Worker. */
const BASE = (import.meta.env?.VITE_API_BASE as string | undefined) ?? "";

async function fail(res: Response): Promise<never> {
  let code = "request_failed";
  let detail: string | undefined;
  let body: unknown;
  try {
    body = await res.json();
    const b = body as { error?: string; message?: string };
    code = b.error ?? code;
    detail = b.message;
  } catch {
    /* non-JSON body */
  }
  throw new ApiError(res.status, code, detail, body);
}

export class Api {
  constructor(
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
    private readonly base = BASE,
    private readonly bearer?: string,
  ) {}

  private send(method: string, path: string, init: { body?: BodyInit; json?: unknown; headers?: HeadersInit } = {}) {
    const headers = new Headers(init.headers);
    if (this.bearer) headers.set("Authorization", `Bearer ${this.bearer}`);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(init.json);
    }
    return this.fetchImpl(`${this.base}${path}`, { method, headers, body, credentials: "same-origin" });
  }

  private async call<T>(method: string, path: string, json?: unknown): Promise<T> {
    const res = await this.send(method, path, { json });
    if (!res.ok) return fail(res);
    // A change to a shared item waits for the partner (D-052): the body is the unchanged item.
    const proposal = res.status === 202 ? res.headers.get("Directory-Proposal") : null;
    if (proposal) globalThis.dispatchEvent?.(new CustomEvent<ProposedDetail>(PROPOSED_EVENT, { detail: { id: proposal } }));
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }

  async health(): Promise<HealthReport> {
    const res = await this.send("GET", "/api/v1/health", { headers: { Accept: "application/json" } });
    // 503 still carries a report describing which check is degraded.
    if (res.ok || res.status === 503) {
      const body = (await res.json()) as Partial<HealthReport>;
      if (body.service === "directory" && Array.isArray(body.checks)) return body as HealthReport;
    }
    return fail(res);
  }

  // ---- Identity ----
  session = () => this.call<SessionState>("GET", "/api/v1/auth/session");
  setupOptions = (setupToken: string, displayName: string) =>
    this.call<CreationOptionsJson>("POST", "/api/v1/auth/setup/options", { setupToken, displayName });
  /** `remember` keeps this device signed in for a year from last use (D-051). */
  setupVerify = (reg: RegistrationJson, remember = false) =>
    this.call<SessionUser>("POST", "/api/v1/auth/setup/verify", { ...reg, remember });
  loginOptions = () => this.call<RequestOptionsJson>("POST", "/api/v1/auth/login/options", {});
  loginVerify = (a: AssertionJson, remember = false) =>
    this.call<SessionUser>("POST", "/api/v1/auth/login/verify", { ...a, remember });
  logout = () => this.call<void>("POST", "/api/v1/auth/logout");
  passkeys = async () => (await this.call<{ passkeys: PasskeyInfo[] }>("GET", "/api/v1/auth/passkeys")).passkeys;
  addPasskeyOptions = () => this.call<CreationOptionsJson>("POST", "/api/v1/auth/passkeys/options", {});
  addPasskeyVerify = (reg: RegistrationJson) => this.call<PasskeyInfo>("POST", "/api/v1/auth/passkeys/verify", reg);
  deletePasskey = (id: string) => this.call<void>("DELETE", `/api/v1/auth/passkeys/${encodeURIComponent(id)}`);
  tokens = async () => (await this.call<{ tokens: DeviceToken[] }>("GET", "/api/v1/auth/tokens")).tokens;
  createToken = (name: string) => this.call<{ token: DeviceToken; secret: string }>("POST", "/api/v1/auth/tokens", { name });
  deleteToken = (id: string) => this.call<void>("DELETE", `/api/v1/auth/tokens/${encodeURIComponent(id)}`);

  // ---- Household (D-051) ----
  members = async () => (await this.call<{ members: Member[] }>("GET", "/api/v1/auth/members")).members;
  removeMember = (id: string) => this.call<void>("DELETE", `/api/v1/auth/members/${encodeURIComponent(id)}`);
  invites = async () => (await this.call<{ invites: InviteInfo[] }>("GET", "/api/v1/auth/invites")).invites;
  /** Owner only. The secret comes back once. */
  createInvite = () => this.call<{ invite: InviteInfo; secret: string }>("POST", "/api/v1/auth/invites", {});
  revokeInvite = (id: string) => this.call<void>("DELETE", `/api/v1/auth/invites/${encodeURIComponent(id)}`);

  // ---- Assistants over MCP (D-055) ----
  oauthConsent = (query: string) => this.call<OAuthConsent>("GET", `/api/v1/oauth/authorize?${query}`);
  oauthApprove = (body: OAuthApproval) => this.call<{ redirect: string }>("POST", "/api/v1/oauth/approve", body);
  assistants = () => this.call<AssistantGrant[]>("GET", "/api/v1/oauth/grants");
  disconnectAssistant = (id: string) => this.call<void>("DELETE", `/api/v1/oauth/grants/${encodeURIComponent(id)}`);
  joinOptions = (invite: string, displayName: string) =>
    this.call<CreationOptionsJson>("POST", "/api/v1/auth/join/options", { invite, displayName });
  joinVerify = (reg: RegistrationJson, remember = false) =>
    this.call<SessionUser>("POST", "/api/v1/auth/join/verify", { ...reg, remember });

  // ---- Links ----
  links = async (e: EntityRef) =>
    (await this.call<{ links: Linked[] }>("GET", `/api/v1/links?kind=${e.kind}&id=${encodeURIComponent(e.id)}`)).links;
  link = (from: EntityRef, to: EntityRef) => this.call<Linked>("POST", "/api/v1/links", { from, to });
  unlink = (linkId: string) => this.call<void>("DELETE", `/api/v1/links/${encodeURIComponent(linkId)}`);

  // ---- Inbox ----
  inbox = async () => (await this.call<{ items: InboxItem[] }>("GET", "/api/v1/inbox")).items;
  /** `id`: client-chosen id for offline captures (replays answer 409). */
  capture = (text: string, id?: string) => this.call<InboxItem>("POST", "/api/v1/inbox", { text, id });
  deleteInboxItem = (id: string) => this.call<void>("DELETE", `/api/v1/inbox/${encodeURIComponent(id)}`);
  /** `date` (local YYYY-MM-DD) is required when triaging to the journal. */
  triage = (id: string, to: TriageTarget, date?: string) =>
    this.call<Triaged>("POST", `/api/v1/inbox/${encodeURIComponent(id)}/triage`, { to, date });

  // ---- Journal ----
  journal = async (from: string, to: string) =>
    (await this.call<{ entries: JournalSummary[] }>("GET", `/api/v1/journal?from=${from}&to=${to}`)).entries;
  /** `null` when there is no entry for that date. */
  journalEntry = async (date: string): Promise<JournalEntry | null> => {
    try {
      return await this.call<JournalEntry>("GET", `/api/v1/journal/${date}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  };
  putJournal = (date: string, entry: PutJournal) => this.call<JournalEntry>("PUT", `/api/v1/journal/${date}`, entry);
  deleteJournal = (date: string) => this.call<void>("DELETE", `/api/v1/journal/${date}`);

  // ---- Notes ----
  notes = async () => (await this.call<{ notes: NoteSummary[] }>("GET", "/api/v1/notes")).notes;
  note = (id: string) => this.call<Note>("GET", `/api/v1/notes/${encodeURIComponent(id)}`);
  /** Notes that wiki-link to this one. */
  backlinks = async (id: string) =>
    (await this.call<{ notes: NoteSummary[] }>("GET", `/api/v1/notes/${encodeURIComponent(id)}/backlinks`)).notes;
  createNote = (n: { id?: string; title?: string; body?: string; pinned?: boolean }) => this.call<Note>("POST", "/api/v1/notes", n);
  updateNote = (id: string, patch: NotePatch) => this.call<Note>("PATCH", `/api/v1/notes/${encodeURIComponent(id)}`, patch);
  deleteNote = (id: string) => this.call<void>("DELETE", `/api/v1/notes/${encodeURIComponent(id)}`);

  // ---- Diagnostics ----
  reportError = (r: ErrorReport) => this.call<{ id: string }>("POST", "/api/v1/diagnostics/errors", r);
  clientErrors = async () => (await this.call<{ errors: ClientError[] }>("GET", "/api/v1/diagnostics/errors")).errors;
  clearClientErrors = () => this.call<void>("DELETE", "/api/v1/diagnostics/errors");

  // ---- Restore ----
  importBatch = (kind: ImportKind, records: unknown[]) => this.call<ImportReport>("POST", `/api/v1/import/${kind}`, { records });

  // ---- Music ----
  music = () => this.call<MusicLibrary>("GET", "/api/v1/music");
  createPlaylist = (name: string, tracks: string[] = []) => this.call<Playlist>("POST", "/api/v1/music/playlists", { name, tracks });
  updatePlaylist = (id: string, patch: { name?: string; tracks?: string[] }) =>
    this.call<Playlist>("PATCH", `/api/v1/music/playlists/${encodeURIComponent(id)}`, patch);
  deletePlaylist = (id: string) => this.call<void>("DELETE", `/api/v1/music/playlists/${encodeURIComponent(id)}`);

  // ---- Automations ----
  automations = async () => (await this.call<{ automations: Rule[] }>("GET", "/api/v1/automations")).automations;
  createAutomation = (r: NewRule) => this.call<Rule>("POST", "/api/v1/automations", r);
  updateAutomation = (id: string, patch: RulePatch) => this.call<Rule>("PATCH", `/api/v1/automations/${encodeURIComponent(id)}`, patch);
  deleteAutomation = (id: string) => this.call<void>("DELETE", `/api/v1/automations/${encodeURIComponent(id)}`);

  // ---- Preferences ----
  preferences = () => this.call<Preferences>("GET", "/api/v1/preferences");
  updatePreferences = (patch: PreferencesPatch) => this.call<Preferences>("PATCH", "/api/v1/preferences", patch);

  // ---- Calendar ----
  /** Every event, repeats not expanded (see lib/calendar `occurrences`). */
  events = async () => (await this.call<{ events: CalendarEvent[] }>("GET", "/api/v1/events")).events;
  createEvent = (e: NewEvent & { id?: string }) => this.call<CalendarEvent>("POST", "/api/v1/events", e);
  updateEvent = (id: string, patch: EventPatch) => this.call<CalendarEvent>("PATCH", `/api/v1/events/${encodeURIComponent(id)}`, patch);
  deleteEvent = (id: string) => this.call<void>("DELETE", `/api/v1/events/${encodeURIComponent(id)}`);
  /** Cancel, move, or end part of a repeating series, atomically (D-047). */
  splitEvent = (id: string, split: SplitRequest) => this.call<SplitResult>("POST", `/api/v1/events/${encodeURIComponent(id)}/split`, split);

  // ---- Time blocks (D-047) ----
  blocks = async () => (await this.call<{ blocks: TimeBlock[] }>("GET", "/api/v1/blocks")).blocks;
  createBlock = (b: NewBlock & { id?: string }) => this.call<TimeBlock>("POST", "/api/v1/blocks", b);
  updateBlock = (id: string, patch: BlockPatch) => this.call<TimeBlock>("PATCH", `/api/v1/blocks/${encodeURIComponent(id)}`, patch);
  deleteBlock = (id: string) => this.call<void>("DELETE", `/api/v1/blocks/${encodeURIComponent(id)}`);

  // ---- Habits ----
  habits = async (today: string, days = HISTORY_DAYS) =>
    (await this.call<{ habits: HabitView[] }>("GET", `/api/v1/habits?today=${today}&days=${days}`)).habits;
  createHabit = (h: NewHabit & { id?: string }) => this.call<Habit>("POST", "/api/v1/habits", h);
  updateHabit = (id: string, patch: HabitPatch) => this.call<Habit>("PATCH", `/api/v1/habits/${encodeURIComponent(id)}`, patch);
  deleteHabit = (id: string) => this.call<void>("DELETE", `/api/v1/habits/${encodeURIComponent(id)}`);
  /** Idempotent: mark `date` done or not. */
  checkHabit = (id: string, date: string, done: boolean) =>
    this.call<void>(done ? "PUT" : "DELETE", `/api/v1/habits/${encodeURIComponent(id)}/checkins/${date}`);

  // ---- Projects ----
  projects = async (includeArchived = false) =>
    (await this.call<{ projects: Project[] }>("GET", `/api/v1/projects${includeArchived ? "?include=archived" : ""}`)).projects;
  createProject = (p: NewProject & { id?: string }) => this.call<Project>("POST", "/api/v1/projects", p);
  updateProject = (id: string, patch: ProjectPatch) =>
    this.call<Project>("PATCH", `/api/v1/projects/${encodeURIComponent(id)}`, patch);
  deleteProject = (id: string) => this.call<void>("DELETE", `/api/v1/projects/${encodeURIComponent(id)}`);


  // ---- Partner chat and comments (D-057) ----
  messages = (thread: string, before?: number) =>
    this.call<MessagePage>("GET", `/api/v1/messages?thread=${encodeURIComponent(thread)}${before ? `&before=${before}` : ""}`);
  sendMessage = (m: NewMessage) => this.call<Message>("POST", "/api/v1/messages", m);
  markRead = (thread: string, at: number) => this.call<void>("POST", "/api/v1/messages/read", { thread, at });
  unread = () => this.call<Unread>("GET", "/api/v1/messages/unread");
  // ---- Listen Together (D-058) ----
  listen = () => this.call<ListenState>("GET", "/api/v1/listen");
  /** 409 `conflict` carries the current `ListenState` in `ApiError.body`. */
  changeListen = (c: ListenChange) => this.call<ListenState>("PUT", "/api/v1/listen", c);

  // ---- Together (D-052) ----
  together = () => this.call<TogetherOverview>("GET", "/api/v1/together");
  setVisibility = (kind: ShareKind, id: string, change: { level: Level; comments?: boolean; completion?: Share["completion"]; omit?: string[] }) =>
    this.call<LevelOutcome>("PUT", `/api/v1/together/visibility/${kind}/${encodeURIComponent(id)}`, change);
  privacy = () => this.call<PrivacySummary>("GET", "/api/v1/privacy/migration");
  migratePrivacy = () => this.call<PrivacySummary>("POST", "/api/v1/privacy/migration");
  rollbackPrivacy = () => this.call<PrivacySummary>("POST", "/api/v1/privacy/migration/rollback");
  bulkPrivacy = (kind: ShareKind, level: Exclude<Level, "together">) =>
    this.call<{ changed: number }>("POST", "/api/v1/privacy/bulk", { kind, level });
  myShares = async () => (await this.call<{ shares: Share[] }>("GET", "/api/v1/together/shares")).shares;
  propose = (p: NewProposal) => this.call<Proposal>("POST", "/api/v1/together/proposals", p);
  decideProposal = (id: string, verb: "accept" | "decline" | "withdraw") =>
    this.call<Proposal>("POST", `/api/v1/together/proposals/${encodeURIComponent(id)}/${verb}`);
  counterProposal = (id: string, item: Record<string, unknown>, note = "") =>
    this.call<Proposal>("POST", `/api/v1/together/proposals/${encodeURIComponent(id)}/counter`, { item, note });
  /** Mine, Both or Unassigned apply at once; the partner is asked (`proposed`). */
  assign = (kind: ShareKind, id: string, assignee_id: string | null) =>
    this.call<LevelOutcome>("PUT", `/api/v1/together/assign/${kind}/${encodeURIComponent(id)}`, { assignee_id });
  sharedTaskStatus = (id: string, status: string) =>
    this.call<SharedItem>("POST", `/api/v1/together/tasks/${encodeURIComponent(id)}/status`, { status });
  setHomeZone = (timezone: string) => this.call<{ timezone: string }>("PUT", "/api/v1/together/timezone", { timezone });
  ledger = () => this.call<Ledger>("GET", "/api/v1/together/ledger");
  settle = (s: { id: string; amount: number; date: string; note: string }) => this.call<Settlement>("POST", "/api/v1/together/settlements", s);
  partnerBusy = (from: string, to: string) =>
    this.call<{ timezone: string; busy: Busy[] }>("GET", `/api/v1/together/busy?${new URLSearchParams({ from, to, minutes: "30" })}`);
  rhythm = () => this.call<Rhythm>("GET", "/api/v1/together/rhythm");
  setRhythm = (r: Rhythm) => this.call<Rhythm>("PUT", "/api/v1/together/rhythm", r);
  jar = () => this.call<{ items: JarItem[] }>("GET", "/api/v1/together/jar");
  addToJar = (i: { kind: JarItem["kind"]; title: string; note?: string; date?: string }) => this.call<JarItem>("POST", "/api/v1/together/jar", i);
  jarStep = (id: string, step: JarStep) => this.call<JarItem>("POST", `/api/v1/together/jar/${encodeURIComponent(id)}`, step);
  removeFromJar = (id: string) => this.call<void>("DELETE", `/api/v1/together/jar/${encodeURIComponent(id)}`);
  /** Free times for both; `after`/`before` (HH:MM) in each partner's zone, a buffer around busy time, and optionally outside work hours. */
  togetherSlots = async (from: string, to: string, minutes: number, opts: { buffer?: number; after?: string; before?: string; avoidWork?: boolean } = {}) => {
    const q = new URLSearchParams({ from, to, minutes: String(minutes) });
    if (opts.buffer) q.set("buffer", String(opts.buffer));
    if (opts.after) q.set("after", opts.after);
    if (opts.before) q.set("before", opts.before);
    if (opts.avoidWork) q.set("work", "avoid");
    return (await this.call<{ slots: Slot[] }>("GET", `/api/v1/together/slots?${q}`)).slots;
  };

  // ---- Tasks ----
  tasks = async (filter: TaskFilter = "all") =>
    (await this.call<{ tasks: Task[] }>("GET", `/api/v1/tasks?status=${filter}`)).tasks;
  createTask = (t: NewTask) => this.call<Task>("POST", "/api/v1/tasks", t);
  /** `today` (local) dates any automations a completion fires. */
  updateTask = (id: string, patch: TaskPatch) =>
    this.call<Task>("PATCH", `/api/v1/tasks/${encodeURIComponent(id)}?today=${localDate()}`, patch);
  deleteTask = (id: string) => this.call<void>("DELETE", `/api/v1/tasks/${encodeURIComponent(id)}`);
  planTasks = (date: string, minutes?: number, projectId?: string) =>
    this.call<PlanProposal>(
      "GET",
      `/api/v1/tasks/plan?date=${date}${minutes ? `&minutes=${minutes}` : ""}${projectId ? `&project_id=${encodeURIComponent(projectId)}` : ""}`,
    );

  // ---- Budget (D-050) ----
  budget = () => this.call<BudgetData>("GET", "/api/v1/budget");
  setBudgetCurrency = (currency: string) => this.call<{ currency: string }>("PUT", "/api/v1/budget/settings", { currency });
  createBudget = <E extends BudgetEntity>(entity: E, id: string, input: BudgetInputs[E]) =>
    this.call<BudgetRecords[E]>("POST", `/api/v1/budget/${entity}`, { ...input, id });
  replaceBudget = <E extends BudgetEntity>(entity: E, id: string, input: BudgetInputs[E]) =>
    this.call<BudgetRecords[E]>("PUT", `/api/v1/budget/${entity}/${encodeURIComponent(id)}`, input);
  deleteBudget = (entity: BudgetEntity, id: string) => this.call<void>("DELETE", `/api/v1/budget/${entity}/${encodeURIComponent(id)}`);
  postTemplate = (templateId: string, txnId: string) =>
    this.call<{ transaction: BudgetTransaction; template: BudgetTemplate }>("POST", `/api/v1/budget/templates/${encodeURIComponent(templateId)}/post`, { id: txnId });
  importBudget = (transactions: (TransactionInput & { id: string })[]) => this.call<Imported>("POST", "/api/v1/budget/import", { transactions });

  // ---- Categories (D-049) ----
  categories = () => this.call<CategoryListing>("GET", "/api/v1/categories");
  createCategory = (c: NewCategory & { id?: string }) => this.call<Category>("POST", "/api/v1/categories", c);
  updateCategory = (id: string, patch: CategoryPatch) =>
    this.call<Category>("PATCH", `/api/v1/categories/${encodeURIComponent(id)}`, patch);
  deleteCategory = (id: string) => this.call<void>("DELETE", `/api/v1/categories/${encodeURIComponent(id)}`);
  /** Replace the task's categories (idempotent). */
  setTaskCategories = (taskId: string, ids: string[]) =>
    this.call<{ task_id: string; category_ids: string[] }>("PUT", `/api/v1/tasks/${encodeURIComponent(taskId)}/categories`, {
      category_ids: ids,
    });

  // ---- Notifications (D-049) ----
  pushConfig = () => this.call<PushConfig>("GET", "/api/v1/notifications/config");
  pushDevices = () => this.call<Device[]>("GET", "/api/v1/notifications/subscriptions");
  /** Register or renew this browser's push endpoint. */
  registerPush = (endpoint: string, label: string) =>
    this.call<Device>("POST", "/api/v1/notifications/subscriptions", { endpoint, label });
  removePushDevice = (id: string) => this.call<void>("DELETE", `/api/v1/notifications/subscriptions/${encodeURIComponent(id)}`);
  /** Queue a test notification to every device (429 `busy` within 30 s of the last). */
  testPush = () => this.call<{ notice_id: string }>("POST", "/api/v1/notifications/test", {});
  notificationHistory = (limit = 50) => this.call<NotificationHistoryItem[]>("GET", `/api/v1/notifications/history?limit=${limit}`);

  // ---- Reminders (D-049) ----
  /** Every reminder, deleted ones included. */
  reminders = () => this.call<Reminder[]>("GET", "/api/v1/reminders");
  reminder = (id: string) => this.call<Reminder>("GET", `/api/v1/reminders/${encodeURIComponent(id)}`);
  createReminder = (r: NewReminder & { id?: string }) => this.call<Reminder>("POST", "/api/v1/reminders", r);
  updateReminder = (id: string, patch: ReminderPatch) => this.call<Reminder>("PATCH", `/api/v1/reminders/${encodeURIComponent(id)}`, patch);
  /** Soft delete; a second delete purges. */
  deleteReminder = (id: string) => this.call<void>("DELETE", `/api/v1/reminders/${encodeURIComponent(id)}`);
  restoreReminder = (id: string) => this.call<Reminder>("POST", `/api/v1/reminders/${encodeURIComponent(id)}/restore`, {});
  /** Idempotent. `occurrence`: the date meant (default: the current one). */
  completeReminder = (id: string, occurrence?: string) =>
    this.call<Reminder>("POST", `/api/v1/reminders/${encodeURIComponent(id)}/complete`, { occurrence });
  uncompleteReminder = (id: string, occurrence?: string) =>
    this.call<Reminder>("POST", `/api/v1/reminders/${encodeURIComponent(id)}/uncomplete`, { occurrence });
  /** Snooze the current occurrence until an instant (ms); a passed occurrence → 409 `stale`. */
  snoozeReminder = (id: string, until: number, occurrence?: string) =>
    this.call<Reminder>("POST", `/api/v1/reminders/${encodeURIComponent(id)}/snooze`, { until, occurrence });
  reminderHistory = (id: string) => this.call<HistoryEntry[]>("GET", `/api/v1/reminders/${encodeURIComponent(id)}/history`);
  reminderAgenda = (from: string, to: string) => this.call<AgendaItem[]>("GET", `/api/v1/reminders/agenda?from=${from}&to=${to}`);
  reminderLists = () => this.call<ReminderList[]>("GET", "/api/v1/reminder-lists");
  createReminderList = (l: { id?: string; name: string; color?: string }) => this.call<ReminderList>("POST", "/api/v1/reminder-lists", l);
  updateReminderList = (id: string, patch: { name?: string; color?: string }) =>
    this.call<ReminderList>("PATCH", `/api/v1/reminder-lists/${encodeURIComponent(id)}`, patch);
  deleteReminderList = (id: string) => this.call<void>("DELETE", `/api/v1/reminder-lists/${encodeURIComponent(id)}`);

  // ---- Search ----
  search = async (q: string) =>
    (await this.call<{ hits: SearchHit[] }>("GET", `/api/v1/search?q=${encodeURIComponent(q)}`)).hits;

  // ---- Export ----
  async exportData(): Promise<Blob> {
    const res = await this.send("GET", "/api/v1/export");
    if (!res.ok) return fail(res);
    return res.blob();
  }

  // ---- Library ----
  library = async () => (await this.call<{ items: LibraryItem[] }>("GET", "/api/v1/library")).items;
  setProgress = (fileId: string, patch: ProgressPatch) =>
    this.call<Progress>("PUT", `/api/v1/library/${encodeURIComponent(fileId)}/progress`, patch);
  clearProgress = (fileId: string) => this.call<void>("DELETE", `/api/v1/library/${encodeURIComponent(fileId)}/progress`);

  // ---- Files ----
  files = (folder = "") => this.call<Listing>("GET", `/api/v1/files?folder=${encodeURIComponent(folder)}`);
  fileUsage = () => this.call<Usage>("GET", "/api/v1/files/usage");
  /** Streams the file as the request body (the browser sets Content-Length). */
  async uploadFile(folder: string, file: File): Promise<FileEntry> {
    const q = `folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(file.name)}`;
    const res = await this.send("POST", `/api/v1/files?${q}`, {
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
    });
    if (!res.ok) return fail(res);
    return (await res.json()) as FileEntry;
  }
  updateFile = (id: string, patch: { name?: string; folder?: string }) =>
    this.call<FileEntry>("PATCH", `/api/v1/files/${encodeURIComponent(id)}`, patch);
  deleteFile = (id: string) => this.call<void>("DELETE", `/api/v1/files/${encodeURIComponent(id)}`);
  /** Same-origin URL; the session cookie authorizes the download. */
  fileContentUrl = (id: string) => `${this.base}/api/v1/files/${encodeURIComponent(id)}/content`;
}

/** Shared client for the web app. */
export const api = new Api();

/** True when the request never reached the server (offline, DNS, CORS…). */
export function isNetworkError(e: unknown): boolean {
  return e instanceof TypeError;
}
