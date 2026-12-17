import { useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Gauge, MapPin, RotateCcw, ShieldAlert, ShieldX, ShieldCheck, ThumbsUp, X } from "lucide-react";
import { Badge, Button, Card, EmptyState, ErrorNote, PageHeader, Select, Spinner, TableSkeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDateTime, place, timeAgo } from "@/lib/format";
import type { Alert } from "@/lib/types";
import { useBrand } from "./BrandLayout";

const typeLabel: Record<Alert["type"], { label: string; tone: "amber" | "red" }> = {
  multi_city: { label: "Seen in several cities", tone: "amber" },
  post_claim_scan: { label: "Scanned after claim", tone: "red" },
  forged_code: { label: "Forged code", tone: "red" },
  high_risk: { label: "High risk", tone: "red" },
};

export function RiskBadge({ score }: { score: number }) {
  if (!score) return null;
  const tone = score >= 60 ? "red" : score >= 30 ? "amber" : "slate";
  return (
    <Badge tone={tone}>
      <Gauge size={11} /> Risk {score}
    </Badge>
  );
}

export default function Alerts() {
  const { brand, canEdit } = useBrand();
  const api = useApi();
  const [status, setStatus] = useState<"open" | "acknowledged" | "all">("open");
  const { data, error, loading, reload } = useData(() => api.get<{ alerts: Alert[] }>(`/brands/${brand.id}/alerts?status=${status}`), [brand.id, status]);
  const [actionError, setActionError] = useState<string | null>(null);

  async function update(a: Alert, change: { status?: Alert["status"]; resolution?: Alert["resolution"] }) {
    try {
      await api.send("PATCH", `/brands/${brand.id}/alerts/${a.id}`, change);
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't update");
    }
  }

  return (
    <>
      <PageHeader
        title="Alerts"
        subtitle="Raised when a code is scanned after it was claimed, shows up in several cities, travels impossibly fast, turns up outside its market, or carries a forged signature. Your verdicts teach the risk score what fake looks like."
        actions={
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-40" aria-label="Filter">
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="all">All</option>
          </Select>
        }
      />
      <div className="space-y-3">
        <ErrorNote message={error ?? actionError} onRetry={error ? reload : undefined} />
        {loading && !data && <TableSkeleton rows={3} />}
        {data && data.alerts.length === 0 && (
          <EmptyState icon={ShieldCheck} title={status === "open" ? "All clear" : `No ${status === "all" ? "" : status} alerts`}>
            {status === "open"
              ? "No copied or forged codes spotted. You'll see an alert here the moment one is scanned somewhere it shouldn't be."
              : "Nothing to show for this filter."}
          </EmptyState>
        )}
        {data?.alerts.map((a) => (
          <AlertCard key={a.id} alert={a} canEdit={canEdit} onChange={(c) => update(a, c)} />
        ))}
      </div>
    </>
  );
}

function AlertCard({
  alert: a,
  canEdit,
  onChange,
}: {
  alert: Alert;
  canEdit: boolean;
  onChange: (c: { status?: Alert["status"]; resolution?: Alert["resolution"] }) => void;
}) {
  const { brand } = useBrand();
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<{
    scans: { at: string; result: string; city: string | null; country: string | null; risk: number | null }[];
  } | null>(null);
  const t = typeLabel[a.type];

  async function toggle() {
    setOpen(!open);
    if (!history && a.unitId) setHistory(await api.get(`/brands/${brand.id}/alerts/${a.id}/scans`));
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex gap-3">
          {a.type === "forged_code" ? (
            <ShieldX className="mt-0.5 shrink-0 text-red-600" size={18} />
          ) : a.type === "post_claim_scan" || a.type === "high_risk" ? (
            <ShieldAlert className="mt-0.5 shrink-0 text-red-600" size={18} />
          ) : (
            <AlertTriangle className="mt-0.5 shrink-0 text-amber-600" size={18} />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={t.tone}>{t.label}</Badge>
              <RiskBadge score={a.riskScore} />
              {a.resolution === "confirmed_fake" && <Badge tone="red">Confirmed fake</Badge>}
              {a.resolution === "false_alarm" && <Badge tone="green">False alarm</Badge>}
              {a.productName && <span className="text-sm text-slate-500">{a.productName}</span>}
              <span className="text-xs text-slate-400">{timeAgo(a.updatedAt)}</span>
            </div>
            <p className="mt-1 text-sm text-slate-800">{a.message}</p>
            {a.reasons.length > 0 && (
              <ul className="mt-2 space-y-1">
                {a.reasons.slice(0, 4).map((r) => (
                  <li key={r} className="flex gap-2 text-xs text-slate-600">
                    <span className="mt-1.5 h-1 w-1 flex-none rounded-full bg-slate-400" />
                    {r}
                  </li>
                ))}
              </ul>
            )}
            {a.cities.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {a.cities.map((c) => (
                  <span key={c} className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                    <MapPin size={11} /> {c}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          {a.unitId && (
            <Button variant="ghost" onClick={toggle}>
              Scan history {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </Button>
          )}
          {canEdit && a.status === "open" && a.type !== "forged_code" && (
            <>
              <Button variant="secondary" onClick={() => onChange({ resolution: "confirmed_fake" })} title="You checked and it's a counterfeit or copied label">
                <X size={14} /> Confirm fake
              </Button>
              <Button variant="secondary" onClick={() => onChange({ resolution: "false_alarm" })} title="It's genuine, e.g. a shopper who travelled">
                <ThumbsUp size={14} /> False alarm
              </Button>
            </>
          )}
          {canEdit &&
            (a.status === "open" ? (
              <Button variant="ghost" onClick={() => onChange({ status: "acknowledged" })}>
                <Check size={14} /> Acknowledge
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => onChange({ status: "open", resolution: null })}>
                <RotateCcw size={14} /> Reopen
              </Button>
            ))}
        </div>
      </div>
      {open && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          {!history ? (
            <Spinner />
          ) : (
            <ul className="space-y-1.5 text-sm">
              {history.scans.map((s, i) => (
                <li key={i} className="flex justify-between gap-4">
                  <span>{place(s.city, s.country)}</span>
                  <span className="text-slate-500">
                    {s.result.replace(/_/g, " ")}
                    {s.risk ? ` · risk ${s.risk}` : ""}
                  </span>
                  <span className="text-slate-500">{formatDateTime(s.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
