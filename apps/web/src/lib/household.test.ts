import { describe, expect, it, vi } from "vitest";
import { Api, type InviteInfo, type Member } from "./api";
import { householdMessage, inviteFromHash, inviteLink, isJoinRoute, partnerPanelState } from "./household";

const owner: Member = { id: "o", display_name: "Matt", role: "owner", joined_at: 1, you: true };
const partner: Member = { id: "p", display_name: "Sam", role: "partner", joined_at: 2, you: false };
const invite = (status: InviteInfo["status"], expires_at = 10_000): InviteInfo => ({ id: status, created_at: 1, expires_at, status });

describe("join route", () => {
  it("reads the invite from the hash", () => {
    expect(inviteFromHash("#/join?invite=inv_abc-_1")).toBe("inv_abc-_1");
    expect(inviteFromHash("/join?invite=inv_x&utm=1")).toBe("inv_x");
    expect(inviteFromHash("#/join?invite=nope")).toBeUndefined();
    expect(inviteFromHash("#/join")).toBeUndefined();
    expect(inviteFromHash("#/tasks?invite=inv_x")).toBeUndefined();
    expect(isJoinRoute("#/join")).toBe(true);
    expect(isJoinRoute("#/joinery")).toBe(false);
  });

  it("builds a link that round-trips", () => {
    const link = inviteLink("https://d.example/", "inv_a b");
    expect(link).toBe("https://d.example/#/join?invite=inv_a%20b");
    expect(inviteFromHash(new URL(link).hash)).toBe("inv_a b");
  });
});

describe("partner panel state", () => {
  it("is loading until members arrive, then follows the caller's role", () => {
    expect(partnerPanelState(undefined, undefined, 0).kind).toBe("loading");
    expect(partnerPanelState([owner], undefined, 0).kind).toBe("loading");
    expect(partnerPanelState([owner], [], 0)).toEqual({ kind: "invite", active: undefined });
    expect(partnerPanelState([owner, partner], undefined, 0)).toEqual({ kind: "partnered", partner });
    const asPartner = [{ ...owner, you: false }, { ...partner, you: true }];
    expect(partnerPanelState(asPartner, undefined, 0)).toEqual({ kind: "member", owner: { ...owner, you: false } });
  });

  it("shows only a live invite as active", () => {
    const list = [invite("used"), invite("revoked"), invite("active", 500)];
    expect(partnerPanelState([owner], list, 100)).toEqual({ kind: "invite", active: list[2] });
    expect(partnerPanelState([owner], list, 600)).toEqual({ kind: "invite", active: undefined });
  });

  it("explains error codes", () => {
    expect(householdMessage("invite_invalid")).toMatch(/expired/);
    expect(householdMessage("partner_exists")).toMatch(/already has a partner/);
    expect(householdMessage("weird")).toBe("Request failed (weird).");
  });
});

describe("household API", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("calls the household routes", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const responses: Record<string, Response> = {};
    const api = new Api(
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push([String(url), init]);
        return responses[`${init?.method} ${String(url)}`] ?? new Response(null, { status: 204 });
      }),
    );
    responses["GET /api/v1/auth/members"] = json(200, { members: [owner] });
    responses["GET /api/v1/auth/invites"] = json(200, { invites: [invite("active")] });
    responses["POST /api/v1/auth/invites"] = json(201, { invite: invite("active"), secret: "inv_s" });
    responses["POST /api/v1/auth/join/options"] = json(200, { challengeId: "c", publicKey: {} });
    responses["POST /api/v1/auth/join/verify"] = json(201, { id: "p", displayName: "Sam" });

    expect(await api.members()).toEqual([owner]);
    expect(await api.invites()).toEqual([invite("active")]);
    expect((await api.createInvite()).secret).toBe("inv_s");
    await api.revokeInvite("i/1");
    await api.removeMember("p");
    await api.joinOptions("inv_s", "Sam");
    await api.joinVerify({ challengeId: "c" } as never, true);

    const seen = calls.map(([u, i]) => `${i?.method} ${u}`);
    expect(seen).toContain("DELETE /api/v1/auth/invites/i%2F1");
    expect(seen).toContain("DELETE /api/v1/auth/members/p");
    const join = calls.find(([u]) => u.endsWith("/join/options"))!;
    expect(JSON.parse(String(join[1]?.body))).toEqual({ invite: "inv_s", displayName: "Sam" });
    const verify = calls.find(([u]) => u.endsWith("/join/verify"))!;
    expect(JSON.parse(String(verify[1]?.body))).toEqual({ challengeId: "c", remember: true });
  });

  it("surfaces household error codes", async () => {
    const err = await new Api(async () => json(410, { error: "invite_invalid" })).joinOptions("inv_x", "").catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 410, code: "invite_invalid" });
  });
});
