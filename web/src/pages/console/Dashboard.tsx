import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Circle,
  Gauge,
  Gift,
  Package,
  QrCode,
  ScanLine,
  ShieldAlert,
  ShieldX,
} from "lucide-react";
import { Badge, Button, Card, CardTitle, ErrorNote, PageHeader, Select, Skeleton, Stat, cx } from "@/components/ui";
import { HotspotMap } from "@/components/HotspotMap";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { timeAgo } from "@/lib/format";
import type { Alert, Dashboard as DashboardData, RiskSummary } from "@/lib/types";
import { useBrand } from "./BrandLayout";

const GREEN = "#047857";
const AMBER = "#f59e0b";

/** One point per day in the range, so quiet days show as zero rather than vanishing. */
function fillDays(byDay: DashboardData["byDay"], days: number) {
  const map = new Map(byDay.map((d) => [d.date, d]));
  const out = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    const hit = map.get(key);
    out.push({
      date: key,
      label: d.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" }),
      scans: hit?.scans ?? 0,
      warnings: hit?.warnings ?? 0,
    });
  }
  return out;
}

function Onboarding({ totals, base }: { totals: DashboardData["totals"]; base: string }) {
  const steps = [
    {
      done: totals.products > 0,
      title: "Add your first product",
      text: "Name, SKU and the details shoppers will see.",
      to: `${base}/products`,
      cta: "Add product",
    },
    {
      done: totals.batches > 0,
      title: "Create a batch of codes",
      text: "One signed code per unit you'll ship.",
      to: `${base}/batches`,
      cta: "Create batch",
    },
    {
      done: totals.batches > 0,
      title: "Download and print labels",
      text: "A4 label sheets or a CSV for your print vendor.",
      to: `${base}/batches`,
      cta: "Get labels",
    },
    {
      done: totals.scansAllTime > 0,
      title: "Scan your first pack",
      text: "Use any phone camera, or the in-app scanner.",
      to: "/scan",
      cta: "Open scanner",
    },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.findIndex((s) => !s.done);
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="font-semibold text-slate-900">Get your brand protected</h2>
          <p className="text-sm text-slate-500">
            {done} of {steps.length} done
          </p>
        </div>
        <div className="h-2 w-40 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ol className="divide-y divide-slate-100">
        {steps.map((s, i) => (
          <li key={s.title} className={cx("flex items-center gap-4 px-5 py-3.5", i === next && "bg-brand-50/50")}>
            {s.done ? (
              <CheckCircle2 size={20} className="flex-none text-brand-600" />
            ) : (
              <Circle size={20} className="flex-none text-slate-300" />
            )}
            <div className="min-w-0 flex-1">
              <div className={cx("text-sm font-medium", s.done ? "text-slate-400 line-through" : "text-slate-900")}>
                {s.title}
              </div>
              {!s.done && <div className="text-xs text-slate-500">{s.text}</div>}
            </div>
            {i === next && (
              <Link to={s.to} target={s.to === "/scan" ? "_blank" : undefined}>
                <Button size="sm">
                  {s.cta} <ArrowRight size={13} />
                </Button>
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

const alertIcon = { multi_city: AlertTriangle, post_claim_scan: ShieldAlert, forged_code: ShieldX, high_risk: Gauge };

/** Where the fraud risk is: levels, top reasons and riskiest batches. */
function RiskCard({ risk, base }: { risk: RiskSummary; base: string }) {
  const total = risk.levels.low + risk.levels.medium + risk.levels.high;
  const pct = (n: number) => (total ? (n / total) * 100 : 0);
  return (
    <Card>
      <CardTitle
        action={
          <Link to={`${base}/alerts`} className="text-xs font-medium text-brand-700 hover:underline">
            Review alerts
          </Link>
        }
      >
        Fraud risk
      </CardTitle>
      {total === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No scans in this period yet.</p>
      ) : (
        <div className="space-y-5">
          <div>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              <div className="bg-brand-600" style={{ width: `${pct(risk.levels.low)}%` }} />
              <div className="bg-amber-400" style={{ width: `${pct(risk.levels.medium)}%` }} />
              <div className="bg-red-500" style={{ width: `${pct(risk.levels.high)}%` }} />
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-brand-600" />{risk.levels.low.toLocaleString()} low</span>
              <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-400" />{risk.levels.medium.toLocaleString()} medium</span>
              <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-red-500" />{risk.levels.high.toLocaleString()} high</span>
            </div>
          </div>
          {risk.signals.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-medium text-slate-500">Top reasons</div>
              <ul className="space-y-1.5">
                {risk.signals.slice(0, 5).map((s) => (
                  <li key={s.id} className="flex justify-between gap-3 text-sm">
                    <span className="text-slate-700">{s.label}</span>
                    <span className="tabular-nums text-slate-500">{s.scans}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {risk.batches.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-medium text-slate-500">Riskiest batches</div>
              <ul className="space-y-1.5">
                {risk.batches.map((b) => (
                  <li key={b.batchId} className="flex items-center justify-between gap-3 text-sm">
                    <Link to={`${base}/batches`} className="font-mono text-xs text-slate-800 hover:underline">
                      {b.batchNumber}
                    </Link>
                    <span className="flex gap-1.5">
                      {b.high > 0 && <Badge tone="red">{b.high} high</Badge>}
                      {b.medium > 0 && <Badge tone="amber">{b.medium} medium</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[104px] rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <Skeleton className="h-96 rounded-2xl lg:col-span-3" />
        <Skeleton className="h-96 rounded-2xl lg:col-span-2" />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { brand, base } = useBrand();
  const api = useApi();
  const [days, setDays] = useState(30);
  const { data, error, reload } = useData(
    () =>
      Promise.all([
        api.get<DashboardData>(`/brands/${brand.id}/dashboard?days=${days}`),
        api.get<{ alerts: Alert[] }>(`/brands/${brand.id}/alerts?status=open`),
        api.get<RiskSummary>(`/brands/${brand.id}/risk/summary?days=${days}`),
      ]),
    [brand.id, days],
  );

  const [d, alertData, risk] = data ?? [];
  const series = useMemo(() => (d ? fillDays(d.byDay, days) : []), [d, days]);
  const cityData = d?.byCity.map((c) => ({ ...c, normal: c.scans - c.warnings })) ?? [];

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`How ${brand.name} products are being scanned`}
        actions={
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Date range" className="w-40">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 12 months</option>
          </Select>
        }
      />
      <ErrorNote message={error} onRetry={reload} />
      {!d && !error && <DashboardSkeleton />}
      {d && (
        <div className="space-y-6">
          <Onboarding totals={d.totals} base={base} />

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Stat label="Scans" value={d.totals.scans.toLocaleString()} icon={ScanLine} />
            <Stat
              label="Warnings"
              value={d.totals.warnings.toLocaleString()}
              icon={AlertTriangle}
              tone={d.totals.warnings ? "warn" : undefined}
            />
            <Stat
              label="Open alerts"
              value={d.totals.openAlerts}
              icon={ShieldAlert}
              tone={d.totals.openAlerts ? "warn" : undefined}
            />
            <Stat label="Claims" value={d.totals.claims.toLocaleString()} icon={Gift} />
            <Stat label="Codes issued" value={d.totals.units.toLocaleString()} icon={QrCode} />
            <Stat
              label="Batches"
              value={d.totals.batches}
              icon={Boxes}
              hint={`${d.totals.products} product${d.totals.products === 1 ? "" : "s"}`}
            />
          </div>

          {d.totals.scansAllTime > 0 && (
            <>
              <div className="grid gap-6 lg:grid-cols-5">
                <Card className="lg:col-span-3">
                  <CardTitle
                    action={
                      <span className="flex items-center gap-3 text-xs text-slate-500">
                        <span className="flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full bg-brand-700" /> Normal
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full bg-amber-500" /> Some warnings
                        </span>
                        <span className="flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full bg-red-600" /> Hotspot
                        </span>
                      </span>
                    }
                  >
                    Scan map
                  </CardTitle>
                  <HotspotMap points={d.hotspots} />
                </Card>
                <Card className="flex flex-col lg:col-span-2">
                  <CardTitle
                    action={
                      <Link to={`${base}/alerts`} className="text-xs font-medium text-brand-700 hover:underline">
                        View all
                      </Link>
                    }
                  >
                    Open alerts
                  </CardTitle>
                  {alertData?.alerts.length ? (
                    <ul className="-mx-2 space-y-1">
                      {alertData.alerts.slice(0, 6).map((a) => {
                        const Icon = alertIcon[a.type];
                        return (
                          <li key={a.id}>
                            <Link to={`${base}/alerts`} className="flex gap-3 rounded-xl px-2 py-2 hover:bg-slate-50">
                              <span
                                className={cx(
                                  "mt-0.5 grid h-7 w-7 flex-none place-items-center rounded-lg",
                                  a.type === "multi_city" ? "bg-amber-50 text-amber-600" : "bg-red-50 text-red-600",
                                )}
                              >
                                <Icon size={15} />
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm leading-snug text-slate-800">{a.message}</div>
                                <div className="mt-0.5 text-xs text-slate-400">{timeAgo(a.updatedAt)}</div>
                              </div>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                      <CheckCircle2 size={28} className="text-brand-600" />
                      <p className="mt-2 text-sm font-medium text-slate-800">All clear</p>
                      <p className="text-xs text-slate-500">No copied or forged codes spotted.</p>
                    </div>
                  )}
                </Card>
              </div>

              <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
                <Card>
                  <CardTitle>Scans over time</CardTitle>
                  <ResponsiveContainer width="100%" height={240}>
                    <AreaChart data={series} margin={{ left: -20, right: 8, top: 4 }}>
                      <defs>
                        <linearGradient id="omScans" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={GREEN} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={GREEN} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} stroke="#eef2f6" />
                      <XAxis
                        dataKey="label"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={24}
                        tick={{ fill: "#64748b" }}
                      />
                      <YAxis allowDecimals={false} fontSize={11} tickLine={false} axisLine={false} tick={{ fill: "#64748b" }} />
                      <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
                      <Area type="monotone" dataKey="scans" name="Scans" stroke={GREEN} strokeWidth={2} fill="url(#omScans)" />
                      <Area
                        type="monotone"
                        dataKey="warnings"
                        name="Warnings"
                        stroke={AMBER}
                        strokeWidth={2}
                        fill="transparent"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </Card>
                <Card>
                  <CardTitle>Top cities</CardTitle>
                  {cityData.length ? (
                    <ResponsiveContainer width="100%" height={Math.max(220, cityData.length * 30)}>
                      <BarChart data={cityData} layout="vertical" margin={{ left: 0, right: 12 }} barCategoryGap={6}>
                        <CartesianGrid horizontal={false} stroke="#eef2f6" />
                        <XAxis
                          type="number"
                          allowDecimals={false}
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          tick={{ fill: "#64748b" }}
                        />
                        <YAxis
                          type="category"
                          dataKey="city"
                          width={96}
                          fontSize={12}
                          tickLine={false}
                          axisLine={false}
                          interval={0}
                          tick={{ fill: "#334155" }}
                        />
                        <Tooltip
                          cursor={{ fill: "#f8fafc" }}
                          contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }}
                        />
                        <Bar dataKey="normal" name="Normal" stackId="a" fill={GREEN} radius={[4, 0, 0, 4]} />
                        <Bar dataKey="warnings" name="Warnings" stackId="a" fill={AMBER} radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex h-56 flex-col items-center justify-center text-center">
                      <Package size={24} className="text-slate-300" />
                      <p className="mt-2 text-sm text-slate-500">No scans in this period yet.</p>
                    </div>
                  )}
                </Card>
                {risk && <RiskCard risk={risk} base={base} />}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
