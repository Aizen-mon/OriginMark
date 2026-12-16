import { useState } from "react";
import { Link } from "react-router";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle } from "lucide-react";
import { Card, Empty, ErrorNote, PageHeader, Select, Spinner, Stat } from "@/components/ui";
import { HotspotMap } from "@/components/HotspotMap";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { timeAgo } from "@/lib/format";
import type { Alert, Dashboard as DashboardData } from "@/lib/types";
import { useBrand } from "./BrandLayout";

const GREEN = "#047857";
const AMBER = "#d97706";

export default function Dashboard() {
  const { brand, base } = useBrand();
  const api = useApi();
  const [days, setDays] = useState(30);
  const { data, error, loading } = useData(
    () =>
      Promise.all([
        api.get<DashboardData>(`/brands/${brand.id}/dashboard?days=${days}`),
        api.get<{ alerts: Alert[] }>(`/brands/${brand.id}/alerts?status=open`),
      ]),
    [brand.id, days],
  );

  const [d, alertData] = data ?? [];
  const cityData = d?.byCity.map((c) => ({ ...c, genuine: c.scans - c.warnings })) ?? [];

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`Scans of ${brand.name} products`}
        actions={
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Date range" className="w-36">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last year</option>
          </Select>
        }
      />
      <ErrorNote message={error} />
      {loading && !d && <Spinner />}
      {d && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Stat label="Scans" value={d.totals.scans.toLocaleString()} />
            <Stat label="Warnings" value={d.totals.warnings.toLocaleString()} tone={d.totals.warnings ? "warn" : undefined} />
            <Stat label="Open alerts" value={d.totals.openAlerts} tone={d.totals.openAlerts ? "warn" : undefined} />
            <Stat label="Claims" value={d.totals.claims.toLocaleString()} />
            <Stat label="Codes issued" value={d.totals.units.toLocaleString()} />
            <Stat label="Batches" value={d.totals.batches} />
          </div>

          {d.totals.units === 0 && (
            <Empty>
              No codes yet. <Link to={`${base}/products`} className="text-emerald-700 underline">Add a product</Link>, then{" "}
              <Link to={`${base}/batches`} className="text-emerald-700 underline">create a batch</Link> to print codes.
            </Empty>
          )}

          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <h2 className="mb-3 text-sm font-medium text-slate-900">Hotspot map</h2>
              <HotspotMap points={d.hotspots} />
            </Card>
            <Card className="lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-medium text-slate-900">Duplicate alerts</h2>
                <Link to={`${base}/alerts`} className="text-xs text-emerald-700">
                  View all
                </Link>
              </div>
              {alertData?.alerts.length ? (
                <ul className="space-y-3">
                  {alertData.alerts.slice(0, 6).map((a) => (
                    <li key={a.id} className="flex gap-2 text-sm">
                      <AlertTriangle size={16} className="mt-0.5 flex-none text-amber-600" />
                      <div>
                        <div className="text-slate-800">{a.message}</div>
                        <div className="text-xs text-slate-500">{timeAgo(a.updatedAt)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">No open alerts.</p>
              )}
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-sm font-medium text-slate-900">Scans by city</h2>
              {cityData.length ? (
                <ResponsiveContainer width="100%" height={Math.max(200, cityData.length * 28)}>
                  <BarChart data={cityData} layout="vertical" margin={{ left: 10, right: 10 }}>
                    <CartesianGrid horizontal={false} stroke="#e2e8f0" />
                    <XAxis type="number" allowDecimals={false} fontSize={12} />
                    <YAxis type="category" dataKey="city" width={110} fontSize={12} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="genuine" name="Normal" stackId="a" fill={GREEN} />
                    <Bar dataKey="warnings" name="Warnings" stackId="a" fill={AMBER} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <p className="text-sm text-slate-500">No scans in this period.</p>
              )}
            </Card>
            <Card>
              <h2 className="mb-3 text-sm font-medium text-slate-900">Scans over time</h2>
              {d.byDay.length ? (
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={d.byDay} margin={{ left: -10, right: 10 }}>
                    <CartesianGrid stroke="#e2e8f0" />
                    <XAxis dataKey="date" fontSize={12} />
                    <YAxis allowDecimals={false} fontSize={12} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="scans" name="Scans" stroke={GREEN} strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="warnings" name="Warnings" stroke={AMBER} strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <p className="text-sm text-slate-500">No scans in this period.</p>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
