import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { UserButton } from "@clerk/react";
import { ArrowRight, Building2, Plus } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Card, ErrorNote, Field, Input, Skeleton } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import type { Brand } from "@/lib/types";

export default function Workspaces() {
  const api = useApi();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useData(() => api.get<{ brands: Brand[] }>("/me/brands"), []);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setCreateError(null);
    try {
      const { brand } = await api.send<{ brand: Brand }>("POST", "/brands", { name });
      navigate(`/app/${brand.id}/products`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create the workspace");
    } finally {
      setBusy(false);
    }
  }

  if (data?.brands.length === 1 && !new URLSearchParams(location.search).has("all")) {
    return <Navigate to={`/app/${data.brands[0]!.id}`} replace />;
  }

  const first = data && data.brands.length === 0;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200/70 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <Logo />
          <UserButton />
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-8 px-6 py-10">
        <ErrorNote message={error} onRetry={reload} />
        {loading && !data && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-20 rounded-2xl" />
          </div>
        )}
        {data && data.brands.length > 0 && (
          <section>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Your workspaces</h1>
            <p className="mt-1 text-sm text-slate-500">Pick a brand to manage.</p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {data.brands.map((b) => (
                <Link key={b.id} to={`/app/${b.id}`} className="group">
                  <Card className="flex items-center gap-3 transition group-hover:border-brand-300 group-hover:shadow-md">
                    <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-gradient-to-br from-brand-600 to-brand-800 font-semibold text-white">
                      {b.name.trim()[0]?.toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-900">{b.name}</div>
                      <div className="text-xs text-slate-500 capitalize">{b.role}</div>
                    </div>
                    <ArrowRight
                      size={16}
                      className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
                    />
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        )}
        {data && (
          <Card className={first ? "p-8" : undefined}>
            {first && (
              <span className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
                <Building2 size={22} />
              </span>
            )}
            <h2 className={first ? "text-2xl font-semibold tracking-tight text-ink" : "font-semibold text-slate-900"}>
              {first ? "Welcome to OriginMark" : "Add another brand"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {first
                ? "Start by creating a workspace for your brand. It gets its own signing key, and its data never mixes with any other brand's."
                : "Each brand gets its own workspace and signing key. Data never mixes between workspaces."}
            </p>
            <form onSubmit={create} className="mt-5 flex flex-wrap items-end gap-3">
              <div className="min-w-60 flex-1">
                <Field label="Brand name">
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Acme Nutrition"
                    required
                    minLength={2}
                    maxLength={120}
                  />
                </Field>
              </div>
              <Button type="submit" disabled={busy}>
                <Plus size={16} /> {busy ? "Creating…" : "Create workspace"}
              </Button>
            </form>
            <div className="mt-3">
              <ErrorNote message={createError} />
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}
