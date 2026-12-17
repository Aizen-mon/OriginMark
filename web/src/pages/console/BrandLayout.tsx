import { NETWORK_ERROR } from "@/lib/http";
import { NavLink, Outlet, useOutletContext, useParams, Link, useLocation } from "react-router";
import { UserButton } from "@clerk/react";
import { Bell, Boxes, Camera, ChevronsUpDown, LayoutDashboard, Package, Settings as SettingsIcon, Sparkles, Store, Users, MessageCircle } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Skeleton, cx } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import type { Brand } from "@/lib/types";

export interface BrandContext {
  brand: Brand;
  base: string;
  canEdit: boolean;
  reloadBrand: () => Promise<void>;
}

export const useBrand = () => useOutletContext<BrandContext>();

const nav = [
  { to: "", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "insights", label: "Ask OriginMark", icon: Sparkles },
  { to: "products", label: "Products", icon: Package },
  { to: "batches", label: "Batches & codes", icon: Boxes },
  { to: "alerts", label: "Alerts", icon: Bell, badge: true },
  { to: "customers", label: "Customers & rewards", icon: Users },
  { to: "followups", label: "Follow-ups", icon: MessageCircle },
  { to: "sellers", label: "Sellers", icon: Store },
  { to: "settings", label: "Settings", icon: SettingsIcon },
];

function BrandAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cx(
        "grid flex-none place-items-center rounded-lg bg-gradient-to-br from-brand-600 to-brand-800 font-semibold text-white",
        className ?? "h-8 w-8 text-sm",
      )}
    >
      {name.trim()[0]?.toUpperCase()}
    </span>
  );
}

function LayoutSkeleton() {
  return (
    <div className="flex min-h-screen" aria-busy="true">
      <aside className="hidden w-64 flex-none border-r border-slate-200 bg-white p-4 md:block">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="mt-8 h-12 w-full" />
        <div className="mt-6 space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </aside>
      <main className="flex-1 p-8">
        <Skeleton className="h-8 w-56" />
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="mt-6 h-72 w-full" />
      </main>
    </div>
  );
}

export default function BrandLayout() {
  const { brandId = "" } = useParams();
  const { pathname } = useLocation();
  const api = useApi();
  // Reload on navigation so the alerts badge stays current.
  const { data, error, loading, reload } = useData(() => api.get<{ brand: Brand }>(`/brands/${brandId}`), [brandId, pathname]);

  if (loading && !data) return <LayoutSkeleton />;
  if (error || !data) {
    const isNetwork = !!error && (error === NETWORK_ERROR || error.startsWith("Something went wrong"));
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <Logo />
        <h1 className="text-lg font-semibold text-slate-900">{isNetwork ? "Can't connect" : "Workspace not available"}</h1>
        <p className="max-w-sm text-sm text-slate-600">
          {isNetwork
            ? error
            : "This workspace doesn't exist, or you don't have access to it. If a teammate invited you, open the link from their email."}
        </p>
        <div className="flex gap-2">
          {isNetwork && <Button onClick={reload}>Try again</Button>}
          <Link to="/app?all">
            <Button variant="secondary">Back to your workspaces</Button>
          </Link>
        </div>
      </div>
    );
  }

  const brand = data.brand;
  const base = `/app/${brandId}`;
  const ctx: BrandContext = { brand, base, canEdit: brand.role !== "viewer", reloadBrand: reload };
  const linkCls = ({ isActive }: { isActive: boolean }) =>
    cx(
      "group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors",
      isActive ? "bg-brand-50 font-medium text-brand-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
    );

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 flex-none border-r border-slate-200 bg-white md:block">
        <div className="sticky top-0 flex h-screen flex-col px-3 py-5">
          <div className="px-2">
            <Logo />
          </div>
          <Link
            to="/app?all"
            className="mt-6 flex items-center gap-2.5 rounded-xl border border-slate-200 px-2.5 py-2 hover:bg-slate-50"
          >
            <BrandAvatar name={brand.name} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-slate-900">{brand.name}</div>
              <div className="text-xs text-slate-500 capitalize">{brand.role}</div>
            </div>
            <ChevronsUpDown size={15} className="text-slate-400" />
          </Link>
          <nav className="mt-5 space-y-0.5">
            {nav.map(({ to, label, icon: Icon, end, badge }) => (
              <NavLink key={label} to={to ? `${base}/${to}` : base} end={end} className={linkCls}>
                <Icon size={17} className="opacity-80" />
                <span className="flex-1">{label}</span>
                {badge && !!brand.openAlerts && (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
                    {brand.openAlerts}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto space-y-3">
            <Link
              to="/scan"
              target="_blank"
              className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <Camera size={17} className="opacity-80" /> Scan a code
            </Link>
            <div className="flex items-center gap-2.5 border-t border-slate-100 px-2.5 pt-4">
              <UserButton />
              <span className="text-xs text-slate-500">Your account</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-[1000] border-b border-slate-200 bg-white/90 backdrop-blur md:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <Link to="/app?all" className="flex min-w-0 items-center gap-2">
              <BrandAvatar name={brand.name} className="h-7 w-7 text-xs" />
              <span className="truncate text-sm font-semibold">{brand.name}</span>
            </Link>
            <div className="flex items-center gap-3">
              <Link to="/scan" target="_blank" aria-label="Scan a code" className="text-slate-600">
                <Camera size={20} />
              </Link>
              <UserButton />
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-2">
            {nav.map(({ to, label, end }) => (
              <NavLink
                key={label}
                to={to ? `${base}/${to}` : base}
                end={end}
                className={({ isActive }) =>
                  cx(
                    "rounded-full px-3 py-1 text-sm whitespace-nowrap",
                    isActive ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-600",
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
        <main className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-8">
          <Outlet context={ctx} />
        </main>
      </div>
    </div>
  );
}
