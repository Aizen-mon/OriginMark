import { useState } from "react";
import { Link2, Sparkles } from "lucide-react";
import { Badge, Button, Card, ErrorNote, Spinner } from "@/components/ui";
import { useApi } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { SellerTriage } from "@/lib/types";

const PRIORITY = {
  high: { label: "High", tone: "red" },
  medium: { label: "Medium", tone: "amber" },
  low: { label: "Low", tone: "slate" },
} as const;

const ACTION: Record<SellerTriage["groups"][number]["suggestedAction"], string> = {
  request_takedown: "Request a takedown",
  investigate: "Investigate (check the listing or do a test buy)",
  watch: "Keep watching",
  check_if_authorized: "Confirm it's an authorized reseller",
};

/** "Triage with AI": groups sellers that look like the same shop and says which to act on first. Read only. */
export function SellerTriagePanel({ brandId, onOpenSeller }: { brandId: string; onOpenSeller: (id: string) => void }) {
  const api = useApi();
  const [result, setResult] = useState<SellerTriage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.send<SellerTriage>("POST", `/brands/${brandId}/sellers/triage`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't run the triage");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Sparkles size={16} className="text-brand-700" /> AI triage
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Groups sellers that look like the same shop under different names or marketplaces, and says which to act on first. It only
            reads; you still decide each seller's status.
          </p>
        </div>
        <Button variant="secondary" onClick={run} disabled={busy}>
          {busy ? <Spinner className="h-4 w-4" /> : <Sparkles size={15} />} {result ? "Run again" : "Triage sellers"}
        </Button>
      </div>
      {busy && <p className="mt-3 text-sm text-slate-500">Reading the reports. On a local model this can take up to a minute…</p>}
      {error && (
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
      )}
      {result && !busy && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-700">{result.summary}</p>
          {result.note && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{result.note}</p>}
          {result.groups.map((g, i) => (
            <div key={i} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={PRIORITY[g.priority].tone}>{PRIORITY[g.priority].label} priority</Badge>
                {g.likelySameSeller && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <Link2 size={12} /> Probably the same seller
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {g.sellers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onOpenSeller(s.id)}
                    className="rounded-lg bg-slate-50 px-2 py-1 text-left text-sm ring-1 ring-slate-200 hover:bg-slate-100"
                  >
                    <span className="font-medium text-slate-900">{s.name ?? "Unnamed seller"}</span>
                    <span className="text-xs text-slate-500">
                      {" "}
                      · {s.marketplaceLabel} · score {s.score}
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-sm text-slate-600">{g.reason}</p>
              <p className="mt-1 text-sm font-medium text-slate-800">Next step: {ACTION[g.suggestedAction]}</p>
            </div>
          ))}
          <p className="text-xs text-slate-400">
            {result.source === "ai" ? `By ${result.model}` : "By the built-in rules"} · {result.sellersConsidered} sellers awaiting review ·{" "}
            {timeAgo(result.generatedAt)}. AI can be wrong; check the reports before requesting a takedown.
          </p>
        </div>
      )}
    </Card>
  );
}
