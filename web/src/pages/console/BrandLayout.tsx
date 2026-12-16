import { NavLink, Outlet, useOutletContext, useParams, Link } from "react-router";
import { UserButton } from "@clerk/react";
import { Bell, Boxes, Camera, LayoutDashboard, Package, Settings as SettingsIcon, Users } from "lucide-react";
import { Logo } from "@/components/Logo";
import { ErrorNote, Spinner, cx } from "@/components/ui";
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
  { to: "products", label: "Products", icon: Package },
  { to: "batches", label: "Batches & codes", icon: Boxes },
  { to: "alerts", label: "Alerts", icon: Bell },
  { to: "customers", label: "Customers & rewards", icon: Users },
  { to: "settings", label: "Settings", icon: SettingsIcon },
];

export default function BrandLayout() {
  const { brandId = "" } = useParams();
  const api = useApi();
  const { data, error, loading, reload } = useData(() => api.get<{ brand: Brand }>(`/brands/${brandId}`), [brandId]);

  if (loading && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="mx-auto max-w-md p-10">
        <ErrorNote message={error ?? "Workspace not found"} />
        <Link to="/app?all" className="mt-4 block text-sm text-emerald-700">
          Back to workspaces
        </Link>
      </div>
    );
  }

  const base = `/app/${brandId}`;
  const ctx: BrandContext = { brand: data.brand, base, canEdit: data.brand.role !== "viewer", reloadBrand: reload };

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 flex-none flex-col border-r border-slate-200 bg-white px-3 py-5 md:flex">
        <div className="px-2">
          <Logo />
        </div>
        <Link to="/app?all" className="mt-6 block rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
          <div className="truncate font-medium text-slate-900">{data.brand.name}</div>
          <div className="text-xs text-slate-500 capitalize">{data.brand.role}</div>
        </Link>
        <nav className="mt-4 space-y-0.5">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={label}
              to={to ? `${base}/${to}` : base}
              end={end}
              className={({ isActive }) =>
                cx(
                  "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm",
                  isActive ? "bg-emerald-50 font-medium text-emerald-800" : "text-slate-600 hover:bg-slate-50",
                )
              }
            >
              <Icon size={16} /> {label}
            </NavLink>
          ))}
        </nav>
        <Link
          to="/scan"
          target="_blank"
          className="mt-4 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-slate-600 hover:bg-slate-50"
        >
          <Camera size={16} /> Scan a code
        </Link>
        <div className="mt-auto px-2">
          <UserButton />
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
          <Logo />
          <div className="flex items-center gap-3">
            <Link to="/scan" target="_blank" aria-label="Scan a code" className="text-slate-600">
              <Camera size={20} />
            </Link>
            <UserButton />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-2 py-2 md:hidden">
          {nav.map(({ to, label, end }) => (
            <NavLink
              key={label}
              to={to ? `${base}/${to}` : base}
              end={end}
              className={({ isActive }) => cx("rounded-md px-2.5 py-1 text-sm whitespace-nowrap", isActive ? "bg-emerald-50 text-emerald-800" : "text-slate-600")}
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <main className="mx-auto max-w-6xl p-4 md:p-8">
          <Outlet context={ctx} />
        </main>
      </div>
    </div>
  );
}
