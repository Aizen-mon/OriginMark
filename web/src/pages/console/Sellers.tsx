import { useEffect, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, ChevronRight, Download, ExternalLink, Receipt, ShieldAlert, Store, X } from "lucide-react";
import { Badge, Button, Card, EmptyState, ErrorNote, PageHeader, Spinner, Stat, Textarea, cx } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDateTime, timeAgo } from "@/lib/format";
import type { Seller, SellerReport, SellerStatus } from "@/lib/types";
import { useBrand } from "./BrandLayout";
import { SellerTriagePanel } from "@/components/SellerTriagePanel";

interface SellersData {
  summary: { sellers: number; reports: number; likelyFake: number; blocked: number };
  sellers: Seller[];
}

const STATUS: Record<SellerStatus, { label: string; tone: "slate" | "green" | "amber" | "red" }> = {
  unreviewed: { label: "Not reviewed", tone: "slate" },
  authorized: { label: "Authorized", tone: "green" },
  suspicious: { label: "Suspicious", tone: "amber" },
  blocked: { label: "Takedown", tone: "red" },
};
const FILTERS: (SellerStatus | "all")[] = ["all", "unreviewed", "suspicious", "blocked", "authorized"];

export function scoreTone(score: number) {
  return score >= 60 ? "red" : score >= 30 ? "amber" : "slate";
}

function ScorePill({ score }: { score: number }) {
  const tone = scoreTone(score);
  return (
    <span
      className={cx(
        "inline-flex min-w-11 justify-center rounded-lg px-2 py-1 text-sm font-semibold tabular-nums",
        tone === "red" ? "bg-red-50 text-red-700" : tone === "amber" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600",
      )}
      title="Suspicion score, 0 to 100"
    >
      {score}
    </span>
  );
}

export default function Sellers() {
  const { brand, canEdit } = useBrand();
  const api = useApi();
  const [filter, setFilter] = useState<SellerStatus | "all">("all");
  const { data, error, loading, reload } = useData(
    () => api.get<SellersData>(`/brands/${brand.id}/sellers${filter === "all" ? "" : `?status=${filter}`}`),
    [brand.id, filter],
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Sellers"
        subtitle="Where shoppers say they bought your packs. Sellers whose packs keep scanning as copies rise to the top."
        actions={
          <Button
            variant="secondary"
            onClick={() => api.download(`/brands/${brand.id}/sellers/export.csv`, "sellers.csv").catch((e) => setExportError(e.message))}
          >
            <Download size={16} /> Export for takedowns
          </Button>
        }
      />
      <div className="space-y-4">
        <ErrorNote message={error ?? exportError} onRetry={error ? reload : undefined} />
        {data && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Sellers named" value={data.summary.sellers.toLocaleString()} icon={Store} />
            <Stat label="Shopper reports" value={data.summary.reports.toLocaleString()} icon={Receipt} />
            <Stat label="Likely selling fakes" value={data.summary.likelyFake.toLocaleString()} icon={ShieldAlert} />
            <Stat label="Marked for takedown" value={data.summary.blocked.toLocaleString()} icon={Ban} />
          </div>
        )}
        {data && data.summary.sellers > 0 && (
          <SellerTriagePanel
            brandId={brand.id}
            onOpenSeller={(id) => {
              setFilter("all");
              setOpenId(id);
              requestAnimationFrame(() => document.getElementById(`seller-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
            }}
          />
        )}
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cx("rounded-lg px-3 py-1.5 text-sm", filter === f ? "bg-brand-50 font-medium text-brand-800" : "text-slate-600 hover:bg-slate-100")}
            >
              {f === "all" ? "All" : STATUS[f].label}
            </button>
          ))}
        </div>

        {loading && !data && (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        )}
        {data && data.sellers.length === 0 && (
          <EmptyState icon={Store} title={filter === "all" ? "No seller reports yet" : "No sellers with this status"}>
            {filter === "all"
              ? "After scanning, shoppers are asked where they bought the pack. Their answers are grouped by seller here, with the ones linked to copied codes first."
              : "Change the filter to see the other sellers."}
          </EmptyState>
        )}
        {data && data.sellers.length > 0 && (
          <ul className="space-y-2">
            {data.sellers.map((s) => (
              <li key={s.id} id={`seller-${s.id}`} className="rounded-2xl border border-slate-200/80 bg-white shadow-xs">
                <button
                  className="flex w-full items-center gap-3 p-4 text-left"
                  onClick={() => setOpenId(openId === s.id ? null : s.id)}
                  aria-expanded={openId === s.id}
                >
                  <ScorePill score={s.score} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium text-slate-900">{s.name ?? (s.url ? new URL(s.url).hostname : "Unnamed seller")}</span>
                      <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {s.marketplaceLabel} · {s.reports} {s.reports === 1 ? "report" : "reports"}
                      {s.warningReports > 0 && <span className="text-amber-700"> · {s.warningReports} already looked copied</span>}
                      {s.flaggedUnits > 0 && <span className="text-red-700"> · {s.flaggedUnits} {s.flaggedUnits === 1 ? "pack" : "packs"} flagged</span>}
                      {s.cities.length > 0 && ` · ${s.cities.slice(0, 3).join(", ")}`}
                      {s.lastReportAt && ` · ${timeAgo(s.lastReportAt)}`}
                    </div>
                  </div>
                  <ChevronRight size={18} className={cx("flex-none text-slate-400 transition-transform", openId === s.id && "rotate-90")} />
                </button>
                {openId === s.id && <SellerDetail sellerId={s.id} canEdit={canEdit} onChanged={reload} />}
              </li>
            ))}
          </ul>
        )}
        <Card className="text-sm text-slate-600">
          The score mixes how often a seller's packs already looked copied when the shopper scanned, and how many of their packs raised
          an alert later. A seller needs several reports before the score gets high, so one unlucky report doesn't brand them as fake.
        </Card>
      </div>
    </>
  );
}

function SellerDetail({ sellerId, canEdit, onChanged }: { sellerId: string; canEdit: boolean; onChanged: () => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const { data, error, loading, reload } = useData(
    () => api.get<{ seller: Seller; reports: SellerReport[] }>(`/brands/${brand.id}/sellers/${sellerId}`),
    [brand.id, sellerId],
  );
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

  async function update(patch: { status?: SellerStatus; note?: string }) {
    setBusy(true);
    setSaveError(null);
    try {
      await api.send("PATCH", `/brands/${brand.id}/sellers/${sellerId}`, patch);
      reload();
      onChanged();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data)
    return (
      <div className="flex justify-center border-t border-slate-100 py-6">
        <Spinner />
      </div>
    );
  if (error || !data) return <div className="border-t border-slate-100 p-4"><ErrorNote message={error} onRetry={reload} /></div>;
  const s = data.seller;

  return (
    <div className="space-y-4 border-t border-slate-100 p-4">
      {s.url && (
        <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
          <ExternalLink size={14} /> Open listing
        </a>
      )}
      {canEdit && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {(["authorized", "suspicious", "blocked", "unreviewed"] as SellerStatus[]).map((st) => (
              <Button
                key={st}
                size="sm"
                variant={s.status === st ? "dark" : "secondary"}
                disabled={busy || s.status === st}
                onClick={() => update({ status: st })}
              >
                {st === "authorized" && <CheckCircle2 size={14} />}
                {st === "suspicious" && <AlertTriangle size={14} />}
                {st === "blocked" && <Ban size={14} />}
                {STATUS[st].label}
              </Button>
            ))}
          </div>
          <div className="flex items-start gap-2">
            <Textarea
              rows={2}
              maxLength={500}
              placeholder="Note, e.g. takedown request filed on 16 Dec"
              value={note ?? s.note ?? ""}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button size="sm" variant="secondary" disabled={busy || note === null || note === (s.note ?? "")} onClick={() => update({ note: note ?? "" })}>
              Save note
            </Button>
          </div>
          <ErrorNote message={saveError} />
        </div>
      )}
      {!canEdit && s.note && <p className="text-sm text-slate-600">Note: {s.note}</p>}

      <div>
        <h4 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Reports</h4>
        <ul className="mt-2 divide-y divide-slate-100 rounded-xl bg-slate-50 text-sm">
          {data.reports.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <span className="text-slate-800">{r.productName}</span>
              <span className="text-xs text-slate-500">Batch {r.batchNumber}</span>
              {r.city && <span className="text-xs text-slate-500">{r.city}</span>}
              {r.price != null && <span className="text-xs text-slate-500">₹{r.price.toLocaleString("en-IN")}</span>}
              {r.warning && <Badge tone="amber">Looked copied at scan</Badge>}
              {r.packFlagged && <Badge tone="red">Pack flagged</Badge>}
              <span className="ml-auto flex items-center gap-2 text-xs text-slate-500">
                {r.receiptId && (
                  <button className="inline-flex items-center gap-1 text-brand-700 hover:underline" onClick={() => setReceipt(r.receiptId)}>
                    <Receipt size={13} /> Receipt
                  </button>
                )}
                {formatDateTime(r.reportedAt)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {receipt && <ReceiptViewer receiptId={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

function ReceiptViewer({ receiptId, onClose }: { receiptId: string; onClose: () => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    api
      .blobUrl(`/brands/${brand.id}/sellers/receipts/${receiptId}`)
      .then((u) => {
        made = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [api, brand.id, receiptId]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4" onClick={onClose} role="dialog" aria-label="Receipt">
      <div className="relative max-h-full max-w-lg" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="absolute -top-3 -right-3 rounded-full bg-white p-1.5 shadow" aria-label="Close">
          <X size={16} />
        </button>
        {url ? <img src={url} alt="Receipt" className="max-h-[80vh] rounded-xl bg-white" /> : error ? <Card>{error}</Card> : <Spinner />}
      </div>
    </div>
  );
}
