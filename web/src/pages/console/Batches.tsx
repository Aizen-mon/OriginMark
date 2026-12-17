import { useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router";
import { Boxes, FileDown, FileSpreadsheet, Gauge, Gift, Package, Plus, Upload, X } from "lucide-react";
import { RewardFields, rewardSummary } from "@/components/RewardFields";
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, PageHeader, Select, Table, TableSkeleton, Td } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDate } from "@/lib/format";
import { emptyReward, type Batch, type Product, type Reward } from "@/lib/types";
import { useBrand } from "./BrandLayout";

const MAX_UNITS = 20_000;

export default function Batches() {
  const { brand, base, canEdit } = useBrand();
  const api = useApi();
  const { data, error, loading, reload } = useData(
    () =>
      Promise.all([
        api.get<{ batches: Batch[] }>(`/brands/${brand.id}/batches`),
        api.get<{ products: Product[] }>(`/brands/${brand.id}/products`),
      ]),
    [brand.id],
  );
  const [mode, setMode] = useState<"none" | "create" | "import">("none");
  const [actionError, setActionError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [editingReward, setEditingReward] = useState<Batch | null>(null);
  const [editingMarkets, setEditingMarkets] = useState<Batch | null>(null);

  const [batchData, productData] = data ?? [];
  const products = productData?.products ?? [];

  async function download(b: Batch, kind: "pdf" | "csv") {
    setDownloading(`${b.id}:${kind}`);
    setActionError(null);
    try {
      await api.download(
        `/brands/${brand.id}/batches/${b.id}/codes.${kind}`,
        `${kind === "pdf" ? "labels" : "codes"}-${b.batchNumber}.${kind}`,
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDownloading(null);
    }
  }

  async function toggleRecall(b: Batch) {
    const recalled = b.status !== "recalled";
    if (recalled && !window.confirm(`Recall batch ${b.batchNumber}? Shoppers who scan it will be told not to use it.`)) return;
    try {
      await api.send("POST", `/brands/${brand.id}/batches/${b.id}/recall`, {
        recalled,
      });
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't update the batch");
    }
  }

  const renderDates = (b: Batch) => (
    <>
      {b.mfgDate || b.expiryDate ? (
        <>
          Made {formatDate(b.mfgDate)}
          <br />
          Exp. {formatDate(b.expiryDate)}
        </>
      ) : (
        "—"
      )}
      <div className="mt-1 text-slate-500">
        Sold in {b.markets.length ? b.markets.join(", ") : "anywhere"}
        {canEdit && (
          <button className="ml-1 text-brand-700 underline" onClick={() => setEditingMarkets(b)}>
            Edit
          </button>
        )}
      </div>
    </>
  );
  const renderRewards = (b: Batch) => (
    <>
      {b.rewardOverride ? (
        <span className="font-medium text-slate-800">{rewardSummary(b.rewardOverride)}</span>
      ) : (
        <span className="text-slate-500">
          {rewardSummary(products.find((p) => p.id === b.productId)?.reward)}
          <br />
          (product default)
        </span>
      )}
      {canEdit && (
        <button className="mt-1 flex items-center gap-1 text-xs text-brand-700 underline" onClick={() => setEditingReward(b)}>
          <Gift size={12} /> Edit
        </button>
      )}
    </>
  );
  const renderStatus = (b: Batch) => (
    <>
      {b.status === "recalled" ? <Badge tone="red">Recalled</Badge> : <Badge tone="green">Active</Badge>}
      {!!b.unitsHighRisk && (
        <Link to={`${base}/alerts`} className="mt-1 block" title="Packs with at least one high-risk scan">
          <Badge tone="red">
            <Gauge size={11} /> {b.unitsHighRisk} high risk
          </Badge>
        </Link>
      )}
      {canEdit && (
        <button className="mt-1 block text-xs text-slate-500 underline" onClick={() => toggleRecall(b)}>
          {b.status === "recalled" ? "Undo recall" : "Recall"}
        </button>
      )}
    </>
  );
  const renderCodes = (b: Batch) => (
    <>
      {canEdit ? (
        <div className="flex gap-1">
          <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => download(b, "pdf")} disabled={!!downloading}>
            <FileDown size={14} /> {downloading === `${b.id}:pdf` ? "…" : "PDF"}
          </Button>
          <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => download(b, "csv")} disabled={!!downloading}>
            <FileSpreadsheet size={14} /> {downloading === `${b.id}:csv` ? "…" : "CSV"}
          </Button>
        </div>
      ) : (
        <span className="text-xs text-slate-400">Admins only</span>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="Batches & codes"
        subtitle="Each batch gets one signed code per unit. Download them as print-ready labels or CSV for your printer."
        actions={
          canEdit &&
          mode === "none" && (
            <>
              <Button variant="secondary" onClick={() => setMode("import")} disabled={!products.length}>
                <Upload size={16} /> Upload CSV
              </Button>
              <Button onClick={() => setMode("create")} disabled={!products.length}>
                <Plus size={16} /> New batch
              </Button>
            </>
          )
        }
      />
      <div className="space-y-4">
        <ErrorNote message={error ?? actionError} onRetry={error ? reload : undefined} />
        {data && !products.length && (
          <EmptyState
            icon={Package}
            title="Add a product first"
            action={
              <Link to={`${base}/products`}>
                <Button>Add a product</Button>
              </Link>
            }
          >
            Batches belong to a product. Once it exists, create a batch here to get one signed code per unit.
          </EmptyState>
        )}
        {mode === "create" && (
          <CreateBatch
            products={products}
            onDone={async (saved) => {
              setMode("none");
              if (saved) await reload();
            }}
          />
        )}
        {mode === "import" && (
          <ImportBatches
            onDone={async (saved) => {
              setMode("none");
              if (saved) await reload();
            }}
          />
        )}
        {editingMarkets && (
          <BatchMarkets
            batch={editingMarkets}
            onDone={async (saved) => {
              setEditingMarkets(null);
              if (saved) await reload();
            }}
          />
        )}
        {editingReward && (
          <BatchReward
            batch={editingReward}
            productReward={products.find((p) => p.id === editingReward.productId)?.reward ?? emptyReward}
            onDone={async (saved) => {
              setEditingReward(null);
              if (saved) await reload();
            }}
          />
        )}
        {loading && !data && <TableSkeleton />}
        {batchData && batchData.batches.length === 0 && products.length > 0 && mode === "none" && (
          <EmptyState
            icon={Boxes}
            title="No batches yet"
            action={
              canEdit && (
                <Button onClick={() => setMode("create")}>
                  <Plus size={16} /> Create your first batch
                </Button>
              )
            }
          >
            A batch is one production run. You choose how many units, and each gets its own code to print.
          </EmptyState>
        )}
        {batchData && batchData.batches.length > 0 && (
          <>
            {/* Phones: one card per batch, so the download buttons are never off-screen. */}
            <ul className="space-y-3 md:hidden">
              {batchData.batches.map((b) => (
                <li key={b.id} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-medium text-slate-900">{b.batchNumber}</div>
                      <div className="mt-0.5 text-sm text-slate-800">{b.productName}</div>
                    </div>
                    <div className="shrink-0 text-right">{renderStatus(b)}</div>
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                    {[
                      ["Units", b.quantity],
                      ["Scanned", b.unitsScanned],
                      ["Claimed", b.unitsClaimed],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-slate-50 py-2">
                        <dt className="text-[11px] text-slate-500">{k}</dt>
                        <dd className="text-sm font-semibold tabular-nums text-slate-900">{Number(v).toLocaleString()}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-slate-600">
                    <div>{renderDates(b)}</div>
                    <div>{renderRewards(b)}</div>
                  </div>
                  <div className="mt-3 border-t border-slate-100 pt-3">{renderCodes(b)}</div>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={["Batch", "Product", "Units", "Scanned", "Claimed", "Dates", "Rewards", "Status", "Codes"]}>
                {batchData.batches.map((b) => (
                  <tr key={b.id}>
                    <Td className="font-mono text-xs font-medium whitespace-nowrap text-slate-900">{b.batchNumber}</Td>
                    <Td>
                      {b.productName}
                      <div className="font-mono text-xs text-slate-400">{b.sku}</div>
                    </Td>
                    <Td className="tabular-nums">{b.quantity.toLocaleString()}</Td>
                    <Td className="tabular-nums">
                      {b.unitsScanned.toLocaleString()}
                      <div className="mt-1 h-1 w-14 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-brand-600"
                          style={{
                            width: `${Math.min(100, (b.unitsScanned / b.quantity) * 100)}%`,
                          }}
                        />
                      </div>
                    </Td>
                    <Td className="tabular-nums">{b.unitsClaimed.toLocaleString()}</Td>
                    <Td className="text-xs whitespace-nowrap">{renderDates(b)}</Td>
                    <Td className="text-xs">{renderRewards(b)}</Td>
                    <Td>{renderStatus(b)}</Td>
                    <Td className="whitespace-nowrap">{renderCodes(b)}</Td>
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

function CreateBatch({ products, onDone }: { products: Product[]; onDone: (saved: boolean) => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const [form, setForm] = useState({
    productId: products[0]?.id ?? "",
    batchNumber: "",
    quantity: 100,
    mfgDate: "",
    expiryDate: "",
    markets: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.send("POST", `/brands/${brand.id}/batches`, { ...form, markets: splitMarkets(form.markets) });
      onDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the batch");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">New batch</h2>
          <Button type="button" variant="ghost" onClick={() => onDone(false)} aria-label="Close">
            <X size={16} />
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Product">
            <Select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Batch number">
            <Input
              value={form.batchNumber}
              onChange={(e) => setForm({ ...form, batchNumber: e.target.value })}
              required
              maxLength={64}
              pattern="[A-Za-z0-9._/\-]+"
              placeholder="WPI-2612-A"
            />
          </Field>
          <Field label="Units (one code each)" hint={`Up to ${MAX_UNITS.toLocaleString()} per batch`}>
            <Input
              type="number"
              min={1}
              max={MAX_UNITS}
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
              required
            />
          </Field>
          <Field label="Manufactured (optional)">
            <Input type="date" value={form.mfgDate} onChange={(e) => setForm({ ...form, mfgDate: e.target.value })} />
          </Field>
          <Field label="Best before (optional)">
            <Input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
          </Field>
          <Field label="Sold in (optional)" hint="Country codes, states or cities. Scans elsewhere raise the risk score.">
            <Input value={form.markets} onChange={(e) => setForm({ ...form, markets: e.target.value })} placeholder="IN" maxLength={400} />
          </Field>
        </div>
        <ErrorNote message={error} />
        <Button type="submit" disabled={busy}>
          {busy ? `Generating ${form.quantity.toLocaleString()} codes…` : "Create batch and codes"}
        </Button>
      </form>
    </Card>
  );
}

function ImportBatches({ onDone }: { onDone: (saved: boolean) => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<number | null>(null);

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) return setError("File is larger than 500 KB");
    setCsv(await file.text());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.send<{ batches: unknown[] }>("POST", `/brands/${brand.id}/batches/import`, { csv });
      setResult(res.batches.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Upload batches from CSV</h2>
        <Button type="button" variant="ghost" onClick={() => onDone(result !== null)} aria-label="Close">
          <X size={16} />
        </Button>
      </div>
      {result !== null ? (
        <div className="mt-3 space-y-3 text-sm">
          <p>Created {result} batches with their codes.</p>
          <Button onClick={() => onDone(true)}>Done</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <p className="text-sm text-slate-600">
            Columns: <code>sku,batch_number,quantity,mfg_date,expiry_date</code>. Dates are optional, as YYYY-MM-DD. Every row is checked
            before anything is created.
          </p>
          <input type="file" accept=".csv,text/csv" onChange={pick} className="block text-sm" />
          {csv && <pre className="max-h-40 overflow-auto rounded-lg bg-slate-50 p-3 text-xs">{csv.slice(0, 2000)}</pre>}
          <ErrorNote message={error} />
          <Button type="submit" disabled={busy || !csv}>
            {busy ? "Creating…" : "Create batches"}
          </Button>
        </form>
      )}
    </Card>
  );
}

function BatchReward({ batch, productReward, onDone }: { batch: Batch; productReward: Reward; onDone: (saved: boolean) => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const [override, setOverride] = useState(batch.rewardOverride !== null);
  const [reward, setReward] = useState<Reward>(batch.rewardOverride ?? productReward);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.send("PUT", `/brands/${brand.id}/batches/${batch.id}/reward`, {
        rewardOverride: override ? reward : null,
      });
      onDone(true);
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
          <h2 className="font-semibold">Rewards for batch {batch.batchNumber}</h2>
          <Button type="button" variant="ghost" onClick={() => onDone(false)} aria-label="Close">
            <X size={16} />
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" checked={!override} onChange={() => setOverride(false)} />
          Use the product's rewards ({rewardSummary(productReward)})
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" checked={override} onChange={() => setOverride(true)} />
          Set different rewards for this batch, e.g. a promo run or its own lab report
        </label>
        {override && <RewardFields value={reward} onChange={setReward} />}
        <ErrorNote message={error} />
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save rewards"}
        </Button>
      </form>
    </Card>
  );
}

function splitMarkets(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((m) => m.trim()).filter(Boolean))];
}

function BatchMarkets({ batch, onDone }: { batch: Batch; onDone: (saved: boolean) => void }) {
  const { brand } = useBrand();
  const api = useApi();
  const [text, setText] = useState(batch.markets.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.send("PUT", `/brands/${brand.id}/batches/${batch.id}/markets`, { markets: splitMarkets(text) });
      onDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="max-w-xl space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Where batch {batch.batchNumber} is sold</h2>
          <Button type="button" variant="ghost" onClick={() => onDone(false)} aria-label="Close">
            <X size={16} />
          </Button>
        </div>
        <Field label="Markets" hint="Country codes (IN), states (Maharashtra) or cities, separated by commas. Leave empty for anywhere.">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="IN" maxLength={400} autoFocus />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save markets"}
        </Button>
      </form>
    </Card>
  );
}
