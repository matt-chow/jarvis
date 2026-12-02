// Household helpers (D-051 slice 1b): invite links, the join route, and what
// the Settings "Partner" panel shows. Pure, so they're unit-tested.
import type { InviteInfo, Member } from "./api";

const INVITE_PREFIX = "inv_";

/** The invite secret from a `#/join?invite=…` route, or undefined. */
export function inviteFromHash(hash: string): string | undefined {
  const m = /^#?\/join(?:\?(.*))?$/.exec(hash);
  if (!m) return undefined;
  const secret = new URLSearchParams(m[1] ?? "").get("invite")?.trim();
  return secret && secret.startsWith(INVITE_PREFIX) ? secret : undefined;
}

/** True for any `#/join` route, with or without a usable invite. */
export const isJoinRoute = (hash: string): boolean => /^#?\/join(?:\?|$)/.test(hash);

/** The link the owner sends their partner. */
export function inviteLink(origin: string, secret: string): string {
  return `${origin.replace(/\/$/, "")}/#/join?invite=${encodeURIComponent(secret)}`;
}

export type PartnerPanelState =
  | { kind: "loading" }
  | { kind: "invite"; active?: InviteInfo }
  | { kind: "partnered"; partner: Member }
  | { kind: "member"; owner?: Member };

/** What the Partner panel shows, from the caller's point of view. */
export function partnerPanelState(members: Member[] | undefined, invites: InviteInfo[] | undefined, now: number): PartnerPanelState {
  if (!members) return { kind: "loading" };
  const me = members.find((m) => m.you);
  if (me?.role !== "owner") return { kind: "member", owner: members.find((m) => m.role === "owner") };
  const partner = members.find((m) => m.role === "partner");
  if (partner) return { kind: "partnered", partner };
  if (!invites) return { kind: "loading" };
  const active = invites.find((i) => i.status === "active" && i.expires_at > now);
  return { kind: "invite", active };
}

const MESSAGES: Record<string, string> = {
  invite_invalid: "This invite link has expired, was already used, or was cancelled. Ask for a new one.",
  partner_exists: "This Directory already has a partner.",
  owner_only: "Only the owner can manage invites and members.",
  session_required: "Sign in with a passkey to manage your household.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  challenge_invalid: "The request expired. Try again.",
  auth_not_configured: "Sign-in is not configured on the server.",
  not_found: "That was already removed.",
};

/** A sentence for a household API error code. */
export const householdMessage = (code: string): string => MESSAGES[code] ?? `Request failed (${code}).`;
