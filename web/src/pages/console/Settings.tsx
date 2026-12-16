import { useState, type FormEvent } from "react";
import { Button, Card, ErrorNote, Field, Input, PageHeader, Spinner, Table, Td, Select } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDate } from "@/lib/format";
import type { Brand } from "@/lib/types";
import { useBrand } from "./BrandLayout";

export default function Settings() {
  const { brand, canEdit, reloadBrand } = useBrand();
  const api = useApi();
  const [form, setForm] = useState({ name: brand.name, supportEmail: "", supportPhone: "", ...brand.settings });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.send<{ brand: Brand }>("PATCH", `/brands/${brand.id}`, form);
      await reloadBrand();
      setMsg({ ok: true, text: "Saved" });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Couldn't save" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-6">
        <Card>
          <form onSubmit={save} className="max-w-lg space-y-4">
            <Field label="Brand name" hint="Shown to shoppers on the scan page">
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                disabled={!canEdit}
                required
                minLength={2}
                maxLength={120}
              />
            </Field>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={form.phoneCapture}
                disabled={!canEdit}
                onChange={(e) => setForm({ ...form, phoneCapture: e.target.checked })}
              />
              <span>
                <span className="block text-sm font-medium text-slate-700">Ask shoppers for a phone number when they claim</span>
                <span className="block text-xs text-slate-500">
                  Optional for the shopper and only saved with their consent. Numbers are encrypted and only owners can export them.
                </span>
              </span>
            </label>
            <Field
              label="Alert when one code is scanned in this many cities"
              hint="2 catches copies fastest; raise it if packs travel with buyers"
            >
              <Input
                type="number"
                min={2}
                max={20}
                value={form.cityAlertThreshold}
                disabled={!canEdit}
                onChange={(e) => setForm({ ...form, cityAlertThreshold: Number(e.target.value) })}
                className="w-28"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Support email" hint="Shown to shoppers when a scan looks wrong or a batch is recalled">
                <Input
                  type="email"
                  value={form.supportEmail}
                  maxLength={200}
                  disabled={!canEdit}
                  placeholder="care@yourbrand.com"
                  onChange={(e) => setForm({ ...form, supportEmail: e.target.value })}
                />
              </Field>
              <Field label="Support phone or WhatsApp">
                <Input
                  type="tel"
                  value={form.supportPhone}
                  maxLength={20}
                  disabled={!canEdit}
                  placeholder="+91 98765 43210"
                  onChange={(e) => setForm({ ...form, supportPhone: e.target.value })}
                />
              </Field>
            </div>
            {msg && (msg.ok ? <p className="text-sm text-brand-700">{msg.text}</p> : <ErrorNote message={msg.text} />)}
            {canEdit && (
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save settings"}
              </Button>
            )}
          </form>
        </Card>
        <Team />
        <SigningKeys />
      </div>
    </>
  );
}

function Team() {
  const { brand } = useBrand();
  const api = useApi();
  const { data, error, reload } = useData(
    () => api.get<{ members: { userId: string; role: string; addedAt: string }[] }>(`/brands/${brand.id}/members`),
    [brand.id],
  );
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<"admin" | "viewer">("viewer");
  const [actionError, setActionError] = useState<string | null>(null);
  const isOwner = brand.role === "owner";

  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      await api.send("POST", `/brands/${brand.id}/members`, { userId: userId.trim(), role });
      setUserId("");
      setActionError(null);
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't add member");
    }
  }

  async function remove(id: string) {
    try {
      await api.send("DELETE", `/brands/${brand.id}/members/${encodeURIComponent(id)}`);
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't remove member");
    }
  }

  return (
    <Card>
      <h2 className="font-semibold">Team</h2>
      <p className="mt-1 text-sm text-slate-500">Admins can manage products and codes. Viewers can only see data.</p>
      <div className="mt-4 space-y-3">
        <ErrorNote message={error ?? actionError} />
        {!data ? (
          <Spinner />
        ) : (
          <Table head={["User", "Role", "Added", ""]}>
            {data.members.map((m) => (
              <tr key={m.userId}>
                <Td className="font-mono text-xs">{m.userId}</Td>
                <Td className="capitalize">{m.role}</Td>
                <Td>{formatDate(m.addedAt)}</Td>
                <Td className="text-right">
                  {isOwner && m.role !== "owner" && (
                    <Button variant="ghost" onClick={() => remove(m.userId)}>
                      Remove
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {isOwner && (
          <form onSubmit={add} className="max-w-2xl">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1">
                <Field label="Add by Clerk user ID">
                  <Input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="user_…" required />
                </Field>
              </div>
              <div className="w-32 shrink-0">
                <Select value={role} onChange={(e) => setRole(e.target.value as "admin" | "viewer")} aria-label="Role">
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                </Select>
              </div>
              <Button type="submit">Add</Button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">Your teammate signs up first and sends you their user ID (it starts with user_).</p>
          </form>
        )}
      </div>
    </Card>
  );
}

function SigningKeys() {
  const { brand } = useBrand();
  const api = useApi();
  const { data } = useData(
    () => api.get<{ keys: { kid: string; publicKeyPem: string; active: boolean }[] }>(`/brands/${brand.id}/keys`),
    [brand.id],
  );
  return (
    <Card>
      <h2 className="font-semibold">Signing key</h2>
      <p className="mt-1 text-sm text-slate-500">
        Every code is signed with this brand's Ed25519 key. Share the public key with partners who want to verify codes offline.
      </p>
      {data?.keys.map((k) => (
        <div key={k.kid} className="mt-3">
          <div className="text-xs text-slate-500">
            Key ID <span className="font-mono">{k.kid}</span> {k.active ? "· active" : ""}
          </div>
          <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs">{k.publicKeyPem}</pre>
        </div>
      ))}
    </Card>
  );
}
