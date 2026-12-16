import { useState } from "react";
import { Download, FileCheck2, Gift, ShieldCheck, Star, UserCheck, Users } from "lucide-react";
import { Badge, Button, Card, EmptyState, ErrorNote, PageHeader, Stat, Table, TableSkeleton, Td, cx } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDate, formatDateTime } from "@/lib/format";
import { useBrand } from "./BrandLayout";

interface CustomersData {
  summary: {
    claims: number;
    registered: number;
    members: number;
    pointsIssued: number;
    warranties: number;
    certificates: number;
  };
  claims: {
    id: string;
    productName: string;
    city: string | null;
    phone: string | null;
    claimedAt: string;
    warrantyUntil: string | null;
    points: number;
    certificate: boolean;
  }[];
  members: { id: string; phone: string; points: number; claims: number; joinedAt: string; lastClaimAt: string | null }[];
}

const PAGE = 25;

export default function Customers() {
  const { brand } = useBrand();
  const api = useApi();
  const { data, error, loading, reload } = useData(() => api.get<CustomersData>(`/brands/${brand.id}/customers`), [brand.id]);
  const [tab, setTab] = useState<"claims" | "members">("claims");
  const [shown, setShown] = useState(PAGE);
  const [exportError, setExportError] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Customers & rewards"
        subtitle="Buyers who claimed a pack, the perks they unlocked, and your loyalty members. Phone numbers are stored encrypted and shown masked."
        actions={
          brand.role === "owner" && (
            <Button
              variant="secondary"
              onClick={() =>
                api.download(`/brands/${brand.id}/customers/export.csv`, "customers.csv").catch((e) => setExportError(e.message))
              }
            >
              <Download size={16} /> Export registered
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <ErrorNote message={error ?? exportError} onRetry={error ? reload : undefined} />
        {loading && !data && <TableSkeleton />}
        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <Stat label="Claims" value={data.summary.claims.toLocaleString()} icon={Gift} />
              <Stat label="Registered" value={data.summary.registered.toLocaleString()} icon={UserCheck} />
              <Stat label="Loyalty members" value={data.summary.members.toLocaleString()} icon={Users} />
              <Stat label="Points issued" value={data.summary.pointsIssued.toLocaleString()} icon={Star} />
              <Stat label="Warranties" value={data.summary.warranties.toLocaleString()} icon={ShieldCheck} />
              <Stat label="Reports unlocked" value={data.summary.certificates.toLocaleString()} icon={FileCheck2} />
            </div>

            <div className="flex gap-1">
              {(["claims", "members"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setTab(t);
                    setShown(PAGE);
                  }}
                  className={cx(
                    "rounded-lg px-3 py-1.5 text-sm",
                    tab === t ? "bg-brand-50 font-medium text-brand-800" : "text-slate-600 hover:bg-slate-100",
                  )}
                >
                  {t === "claims" ? "Who claimed" : "Loyalty members"}
                </button>
              ))}
            </div>

            {tab === "claims" &&
              (data.claims.length === 0 ? (
                <EmptyState icon={Gift} title="No claims yet">
                  When shoppers claim a pack after scanning, they show up here. Rewards on your products give them a reason to claim.
                </EmptyState>
              ) : (
                <>
                  <ul className="space-y-2 md:hidden">
                    {data.claims.slice(0, shown).map((c) => (
                      <li key={c.id} className="rounded-xl border border-slate-200/80 bg-white p-3 text-sm shadow-xs">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 font-medium text-slate-900">{c.productName}</div>
                          {c.points > 0 && <Badge tone="green">{c.points} pts</Badge>}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {formatDateTime(c.claimedAt)}
                          {c.city ? ` · ${c.city}` : ""}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          {c.phone ? <span className="font-mono">{c.phone}</span> : <span className="text-slate-400">Not registered</span>}
                          {c.warrantyUntil && <span>Warranty to {formatDate(c.warrantyUntil)}</span>}
                          {c.certificate && (
                            <span className="inline-flex items-center gap-1 text-brand-700">
                              <FileCheck2 size={13} /> Report
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden md:block">
                    <Table head={["Claimed", "Product", "City", "Phone", "Warranty until", "Points", "Report"]}>
                      {data.claims.slice(0, shown).map((c) => (
                        <tr key={c.id}>
                          <Td className="whitespace-nowrap">{formatDateTime(c.claimedAt)}</Td>
                          <Td>{c.productName}</Td>
                          <Td>{c.city ?? "—"}</Td>
                          <Td>
                            {c.phone ? (
                              <span className="font-mono text-xs">{c.phone}</span>
                            ) : (
                              <span className="text-xs text-slate-400">Not registered</span>
                            )}
                          </Td>
                          <Td>{c.warrantyUntil ? formatDate(c.warrantyUntil) : "—"}</Td>
                          <Td className="tabular-nums">{c.points || "—"}</Td>
                          <Td>{c.certificate ? <FileCheck2 size={16} className="text-brand-700" aria-label="Unlocked" /> : "—"}</Td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                </>
              ))}

            {tab === "members" &&
              (data.members.length === 0 ? (
                <EmptyState icon={Star} title="No loyalty members yet">
                  Buyers become members when they register a claim with their phone number.
                </EmptyState>
              ) : (
                <Table head={["Phone", "Points", "Claims", "Joined", "Last claim"]}>
                  {data.members.slice(0, shown).map((m) => (
                    <tr key={m.id}>
                      <Td className="font-mono text-xs">{m.phone}</Td>
                      <Td className="font-medium tabular-nums">{m.points.toLocaleString()}</Td>
                      <Td className="tabular-nums">{m.claims}</Td>
                      <Td className="whitespace-nowrap">{formatDate(m.joinedAt)}</Td>
                      <Td className="whitespace-nowrap">{formatDateTime(m.lastClaimAt)}</Td>
                    </tr>
                  ))}
                </Table>
              ))}
            {(tab === "claims" ? data.claims.length : data.members.length) > shown && (
              <div className="text-center">
                <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                  Show more
                </Button>
              </div>
            )}
            {!brand.settings.phoneCapture && (
              <Card className="text-sm text-slate-600">
                Buyers are asked for a phone number only when the product offers a warranty or points, or when phone capture is on in
                Settings.
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}
