import { Button, Empty, Panel } from "../../components/ui";
import { api, type Ledger, type TogetherOverview } from "../../lib/api";
import { formatMoney } from "../../lib/budget";
import { ownerName, SWATCH_FILL, useOwners } from "../../lib/owners";
import { clientId } from "../../lib/sync";
import { localDate, shortDate } from "../../lib/tasks";
import { ledgerMonths, ledgerRows } from "../../lib/together";
import type { Run } from "./parts";

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" });
const num = (v: unknown) => (typeof v === "number" ? v : 0);

/** Finances (D-064 M5): the balance, six months of shared spending, shared budgets and goals, and the ledger. */
export function Finances({ data, ledger, partnerName, currency, busy, run }: { data: TogetherOverview; ledger: Ledger; partnerName: string; currency: string; busy: boolean; run: Run }) {
  const [owners] = useOwners();
  const me = data.me;
  const money = (n: number) => formatMoney(n, currency);
  const owed = ledger.balance;
  const months = ledgerMonths(ledger, me, localDate());
  const peak = Math.max(1, ...months.map((m) => m.mine + m.theirs));
  const rows = ledgerRows(ledger);
  const payee = new Map(data.shared.filter((s) => s.kind === "budget_transaction").map((s) => [s.item_id, String(s.item.payee || "Expense")]));
  const budgets = data.shared.filter((s) => s.kind === "budget_category" || s.kind === "budget_goal");
  const youName = ownerName(owners, "me", partnerName);
  const theirName = ownerName(owners, "partner", partnerName);
  return (
    <div className="grid gap-[var(--gap-grid)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <Panel title="Balance">
          <p className="font-display text-3xl font-extrabold tracking-[-0.03em] md:text-4xl" role="status">
            {owed > 0 ? `${partnerName} owes you ${money(owed)}` : owed < 0 ? `You owe ${partnerName} ${money(-owed)}` : "You're even"}
          </p>
          <p className="mt-1 text-sm text-muted">Adds up each partner's share of split expenses, less what's been paid back. Only the one who's owed records a payment.</p>
          {owed > 0 && (
            <Button
              variant="primary"
              className="mt-3"
              disabled={busy}
              onClick={() => void run(() => api.settle({ id: clientId(), amount: owed, date: localDate(), note: "" }), `Recorded ${partnerName}'s payment.`)}
            >
              {partnerName} paid me back
            </Button>
          )}
        </Panel>
        <Panel title="Shared spending · 6 months">
          {months.every((m) => m.mine + m.theirs === 0) ? (
            <p className="text-sm text-muted">No split expenses in the last six months.</p>
          ) : (
          <figure>
            <div className="flex h-36 items-end gap-2" role="img" aria-label={months.map((m) => `${monthName(m.month)}: you ${money(m.mine)}, ${partnerName} ${money(m.theirs)}`).join("; ")}>
              {months.map((m) => (
                <div key={m.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                  <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-t-sm border-2 border-edge empty:border-0" style={{ height: `${(100 * (m.mine + m.theirs)) / peak}%` }}>
                    {m.mine > 0 && <div className={SWATCH_FILL[owners.colour.me]} style={{ flexGrow: m.mine }} />}
                    {m.theirs > 0 && <div className={SWATCH_FILL[owners.colour.partner]} style={{ flexGrow: m.theirs }} />}
                  </div>
                  <span className="font-mono text-[11px] text-muted">{monthName(m.month)}</span>
                </div>
              ))}
            </div>
            <figcaption className="mt-2 flex flex-wrap gap-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`size-3 rounded-sm border-2 border-edge ${SWATCH_FILL[owners.colour.me]}`} />{youName} paid</span>
              <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`size-3 rounded-sm border-2 border-edge ${SWATCH_FILL[owners.colour.partner]}`} />{theirName} paid</span>
            </figcaption>
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-xs text-muted hover:text-ink">Show as a table</summary>
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr>
                    <th className="py-1 pr-3 text-left text-xs font-normal text-muted">Month</th>
                    <th className="py-1 pr-3 text-right text-xs font-normal text-muted">{youName} paid</th>
                    <th className="py-1 text-right text-xs font-normal text-muted">{theirName} paid</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.month} className="border-t border-line">
                      <td className="py-1 pr-3">{monthName(m.month)}</td>
                      <td className="py-1 pr-3 text-right font-mono">{money(m.mine)}</td>
                      <td className="py-1 text-right font-mono">{money(m.theirs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </figure>
          )}
        </Panel>
        <Panel title="Budgets & goals">
          {budgets.length === 0 ? (
            <Empty title="No shared budgets" action={<a className="text-sm text-link underline" href="#/budget">Open Budget</a>}>Share a category or a savings goal from Budget and you'll both see how it's going.</Empty>
          ) : (
            <ul className="flex flex-col gap-3">
              {budgets.map((s) => {
                const goal = s.kind === "budget_goal";
                const value = num(goal ? s.item.saved : s.item.spent);
                const of = num(goal ? s.item.target : s.item.monthly_budget);
                const pct = of > 0 ? Math.min(100, Math.round((100 * value) / of)) : 0;
                const name = String(s.item.name ?? (goal ? "Goal" : "Category"));
                return (
                  <li key={`${s.kind}:${s.item_id}`} className="text-sm">
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
                      <span className="whitespace-nowrap font-mono text-xs text-muted">
                        {money(value)}{of > 0 && ` of ${money(of)}`}{goal ? " saved" : " spent"}
                      </span>
                    </div>
                    {of > 0 && (
                      <div role="progressbar" aria-label={name} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-2.5 overflow-hidden rounded-full border-2 border-edge bg-sunken">
                        <div className={`h-full ${!goal && value > of ? "bg-bad" : "bg-mint"}`} style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      <Panel title="Ledger" className="self-start">
        {rows.length === 0 ? (
          <Empty title="Nothing split yet" action={<a className="text-sm text-link underline" href="#/budget">Open Budget</a>}>
            Add {partnerName}'s share to an expense in Budget and share it; it lands here.
          </Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="label text-left">
                <th className="pb-2 font-[inherit]">Date</th>
                <th className="pb-2 font-[inherit]">Entry</th>
                <th className="pb-2 text-right font-[inherit]">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={`${r.type}:${r.id}`} className={r.type === "settle" ? "text-muted" : ""}>
                  <td className="whitespace-nowrap py-2 pr-3 align-top font-mono text-xs">{shortDate(r.date)}</td>
                  <td className="py-2 pr-3">
                    {r.type === "settle" ? (
                      <span>{r.who === me ? "You paid back" : `${partnerName} paid back`}</span>
                    ) : (
                      <>
                        <span className="font-semibold">{payee.get(r.id) ?? "Expense"}</span>
                        <span className="block text-xs text-muted">
                          {r.who === me ? "You paid" : `${partnerName} paid`} · {r.who === me ? `${partnerName}'s` : "your"} share {money(r.share)}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2 text-right align-top font-mono">{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
