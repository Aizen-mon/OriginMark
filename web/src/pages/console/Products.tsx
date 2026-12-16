import { useState, type FormEvent } from "react";
import { Package, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button, Card, EmptyState, ErrorNote, Field, Input, PageHeader, Table, TableSkeleton, Td, Textarea } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { emptyReward, type Product } from "@/lib/types";
import { RewardFields, rewardSummary } from "@/components/RewardFields";
import { useBrand } from "./BrandLayout";

type Draft = Omit<Product, "id" | "attributes"> & { id?: string; attributes: { key: string; value: string }[] };

const blank: Draft = {
  name: "",
  sku: "",
  category: "",
  description: "",
  imageUrl: "",
  attributes: [{ key: "", value: "" }],
  reward: emptyReward,
};

export default function Products() {
  const { brand, canEdit } = useBrand();
  const api = useApi();
  const { data, error, loading, reload } = useData(() => api.get<{ products: Product[] }>(`/brands/${brand.id}/products`), [brand.id]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function remove(p: Product) {
    if (!window.confirm(`Delete ${p.name}?`)) return;
    try {
      await api.send("DELETE", `/brands/${brand.id}/products/${p.id}`);
      setActionError(null);
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't delete");
    }
  }

  const details = (p: Product) =>
    Object.entries(p.attributes)
      .map(([k, v]) => `${k}: ${v}`)
      .join(" · ");
  const renderActions = (p: Product) =>
    canEdit && (
      <>
        <Button
          variant="ghost"
          aria-label={`Edit ${p.name}`}
          onClick={() =>
            setDraft({
              ...p,
              attributes: Object.entries(p.attributes).map(([key, value]) => ({ key, value })).concat({ key: "", value: "" }),
            })
          }
        >
          <Pencil size={15} />
        </Button>
        <Button variant="ghost" aria-label={`Delete ${p.name}`} onClick={() => remove(p)}>
          <Trash2 size={15} />
        </Button>
      </>
    );

  return (
    <>
      <PageHeader
        title="Products"
        subtitle="Anything you sell: protein, supplements, skincare. Details here appear on the scan page."
        actions={
          canEdit && !draft && (
            <Button onClick={() => setDraft(blank)}>
              <Plus size={16} /> Add product
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <ErrorNote message={error ?? actionError} onRetry={error ? reload : undefined} />
        {draft && (
          <ProductForm
            initial={draft}
            onCancel={() => setDraft(null)}
            onSaved={async () => {
              setDraft(null);
              await reload();
            }}
          />
        )}
        {loading && !data && <TableSkeleton />}
        {data && data.products.length === 0 && !draft && (
          <EmptyState
            icon={Package}
            title="No products yet"
            action={
              canEdit && (
                <Button onClick={() => setDraft(blank)}>
                  <Plus size={16} /> Add your first product
                </Button>
              )
            }
          >
            Add what you sell, like a protein powder or a supplement. Its name and details appear on the page shoppers see
            when they scan.
          </EmptyState>
        )}
        {data && data.products.length > 0 && (
          <>
            <ul className="space-y-3 md:hidden">
              {data.products.map((p) => (
                <li key={p.id} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{p.name}</div>
                      <div className="mt-0.5 font-mono text-xs text-slate-400">
                        {p.sku}
                        {p.category ? ` · ${p.category}` : ""}
                      </div>
                    </div>
                    <div className="-mt-1 -mr-2 flex shrink-0">{renderActions(p)}</div>
                  </div>
                  {Object.keys(p.attributes).length > 0 && <p className="mt-2 text-xs text-slate-500">{details(p)}</p>}
                  <p className="mt-2 text-xs text-slate-700">
                    <span className="text-slate-500">Rewards: </span>
                    {rewardSummary(p.reward)}
                  </p>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={["Product", "SKU", "Category", "Details", "Claim rewards", ""]}>
                {data.products.map((p) => (
                  <tr key={p.id}>
                    <Td>
                      <div className="font-medium text-slate-900">{p.name}</div>
                    </Td>
                    <Td className="font-mono text-xs">{p.sku}</Td>
                    <Td>{p.category || "—"}</Td>
                    <Td className="text-xs text-slate-500">{details(p) || "—"}</Td>
                    <Td className="text-xs">{rewardSummary(p.reward)}</Td>
                    <Td className="text-right whitespace-nowrap">{renderActions(p)}</Td>
                  </tr>
                ))}
              </Table>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function ProductForm({ initial, onCancel, onSaved }: { initial: Draft; onCancel: () => void; onSaved: () => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  function setAttr(i: number, patch: Partial<{ key: string; value: string }>) {
    const attributes = d.attributes.map((a, j) => (j === i ? { ...a, ...patch } : a));
    if (i === attributes.length - 1 && (attributes[i]!.key || attributes[i]!.value) && attributes.length < 20) {
      attributes.push({ key: "", value: "" });
    }
    set({ attributes });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const payload = {
      name: d.name,
      sku: d.sku,
      category: d.category,
      description: d.description,
      imageUrl: d.imageUrl,
      attributes: Object.fromEntries(d.attributes.filter((a) => a.key.trim()).map((a) => [a.key.trim(), a.value])),
      reward: d.reward,
    };
    try {
      if (d.id) await api.send("PUT", `/brands/${brand.id}/products/${d.id}`, payload);
      else await api.send("POST", `/brands/${brand.id}/products`, payload);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{d.id ? "Edit product" : "New product"}</h2>
          <Button type="button" variant="ghost" onClick={onCancel} aria-label="Close">
            <X size={16} />
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={d.name} onChange={(e) => set({ name: e.target.value })} required maxLength={160} placeholder="Whey Protein Isolate 1 kg" />
          </Field>
          <Field label="SKU" hint="Letters, numbers, dot, dash, underscore">
            <Input value={d.sku} onChange={(e) => set({ sku: e.target.value })} required maxLength={64} pattern="[A-Za-z0-9._\-]+" placeholder="WPI-1KG-CHOC" />
          </Field>
          <Field label="Category">
            <Input value={d.category} onChange={(e) => set({ category: e.target.value })} maxLength={80} placeholder="Protein powder" />
          </Field>
          <Field label="Image URL" hint="Optional, must start with https://">
            <Input type="url" value={d.imageUrl} onChange={(e) => set({ imageUrl: e.target.value })} maxLength={500} placeholder="https://…" />
          </Field>
        </div>
        <Field label="Description">
          <Textarea rows={3} value={d.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} />
        </Field>
        <div>
          <div className="mb-1 text-sm font-medium text-slate-700">Details shown to shoppers</div>
          <div className="space-y-2">
            {d.attributes.map((a, i) => (
              <div key={i} className="grid grid-cols-2 gap-2">
                <Input placeholder="e.g. Flavour" value={a.key} onChange={(e) => setAttr(i, { key: e.target.value })} maxLength={40} aria-label="Detail name" />
                <Input placeholder="e.g. Chocolate" value={a.value} onChange={(e) => setAttr(i, { value: e.target.value })} maxLength={200} aria-label="Detail value" />
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1 text-sm font-medium text-slate-700">Rewards for buyers who claim</div>
          <p className="mb-3 text-xs text-slate-500">Applies to every batch of this product unless a batch sets its own.</p>
          <RewardFields value={d.reward} onChange={(reward) => set({ reward })} />
        </div>
        <ErrorNote message={error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save product"}
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
