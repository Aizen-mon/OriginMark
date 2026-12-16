import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { UserButton } from "@clerk/react";
import { Building2, Plus } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Card, ErrorNote, Field, Input, Spinner } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import type { Brand } from "@/lib/types";

export default function Workspaces() {
  const api = useApi();
  const navigate = useNavigate();
  const { data, error, loading } = useData(() => api.get<{ brands: Brand[] }>("/me/brands"), []);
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

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-5">
        <Logo />
        <UserButton />
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
        {loading && <Spinner />}
        <ErrorNote message={error} />
        {data && data.brands.length > 0 && (
          <div>
            <h1 className="mb-3 text-lg font-semibold">Your brand workspaces</h1>
            <div className="grid gap-3 sm:grid-cols-2">
              {data.brands.map((b) => (
                <Link key={b.id} to={`/app/${b.id}`}>
                  <Card className="flex items-center gap-3 transition hover:ring-emerald-400">
                    <Building2 className="text-emerald-700" size={20} />
                    <div>
                      <div className="font-medium">{b.name}</div>
                      <div className="text-xs text-slate-500 capitalize">{b.role}</div>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}
        {data && (
          <Card>
            <h2 className="font-semibold">{data.brands.length ? "Create another workspace" : "Set up your brand"}</h2>
            <p className="mt-1 text-sm text-slate-500">
              Each brand gets its own workspace and signing key. Data never mixes between workspaces.
            </p>
            <form onSubmit={create} className="mt-4 flex flex-wrap items-end gap-3">
              <div className="min-w-60 flex-1">
                <Field label="Brand name">
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Nutrition" required minLength={2} maxLength={120} />
                </Field>
              </div>
              <Button type="submit" disabled={busy}>
                <Plus size={16} /> Create workspace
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
