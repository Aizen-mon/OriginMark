import { useState, type FormEvent } from "react";
import { Check, Copy, Mail, RefreshCw } from "lucide-react";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Spinner, Table, Td, Select } from "@/components/ui";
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

interface Member {
  userId: string;
  email: string | null;
  role: string;
  addedAt: string;
}
interface Invite {
  id: string;
  email: string;
  role: "admin" | "viewer";
  expiresAt: string;
  invitedAt: string;
  emailed: boolean;
}

function Team() {
  const { brand } = useBrand();
  const api = useApi();
  const isOwner = brand.role === "owner";
  const { data, error, reload } = useData(
    () =>
      Promise.all([
        api.get<{ members: Member[] }>(`/brands/${brand.id}/members`),
        isOwner ? api.get<{ invites: Invite[] }>(`/brands/${brand.id}/invites`) : Promise.resolve({ invites: [] as Invite[] }),
      ]),
    [brand.id, isOwner],
  );
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "viewer">("viewer");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ email: string; link: string; emailed: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [members, invites] = data ?? [];

  async function invite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setActionError(null);
    try {
      const res = await api.send<{ invite: Invite; link: string }>("POST", `/brands/${brand.id}/invites`, { email: email.trim(), role });
      setSent({ email: res.invite.email, link: res.link, emailed: res.invite.emailed });
      setCopied(false);
      setEmail("");
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't send the invite");
    } finally {
      setBusy(false);
    }
  }

  async function act(fn: () => Promise<unknown>, fallback: string) {
    setActionError(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : fallback);
    }
  }

  return (
    <Card>
      <h2 className="font-semibold">Team</h2>
      <p className="mt-1 text-sm text-slate-500">Admins can manage products and codes. Viewers can only see data.</p>
      <div className="mt-4 space-y-4">
        <ErrorNote message={error ?? actionError} />
        {!members ? (
          <Spinner />
        ) : (
          <Table head={["Member", "Role", "Added", ""]}>
            {members.members.map((m) => (
              <tr key={m.userId}>
                <Td>
                  {m.email ? <div className="text-slate-900">{m.email}</div> : null}
                  <div className="font-mono text-xs text-slate-400">{m.userId}</div>
                </Td>
                <Td className="capitalize">{m.role}</Td>
                <Td className="whitespace-nowrap">{formatDate(m.addedAt)}</Td>
                <Td className="text-right">
                  {isOwner && m.role !== "owner" && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        window.confirm(`Remove ${m.email ?? m.userId} from ${brand.name}?`) &&
                        act(() => api.send("DELETE", `/brands/${brand.id}/members/${encodeURIComponent(m.userId)}`), "Couldn't remove member")
                      }
                    >
                      Remove
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
            {invites?.invites.map((i) => (
              <tr key={i.id} className="bg-slate-50/50">
                <Td>
                  <div className="text-slate-700">{i.email}</div>
                  <div className="text-xs text-slate-400">Invited {formatDate(i.invitedAt)} · expires {formatDate(i.expiresAt)}</div>
                </Td>
                <Td>
                  <span className="capitalize">{i.role}</span> <Badge tone="amber">Pending</Badge>
                </Td>
                <Td>{" "}</Td>
                <Td className="text-right">
                  <Button variant="ghost" onClick={() => act(() => api.send("DELETE", `/brands/${brand.id}/invites/${i.id}`), "Couldn't revoke invite")}>
                    Revoke
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {isOwner && (
          <form onSubmit={invite} className="max-w-2xl">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1">
                <Field label="Invite by email">
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@yourbrand.com" required maxLength={254} />
                </Field>
              </div>
              <div className="w-32 shrink-0">
                <Select value={role} onChange={(e) => setRole(e.target.value as "admin" | "viewer")} aria-label="Role">
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                </Select>
              </div>
              <Button type="submit" disabled={busy}>
                <Mail size={15} /> {busy ? "Sending…" : "Send invite"}
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">They sign in with that email address to join. Links expire after 7 days.</p>
          </form>
        )}
        {sent && (
          <div className="max-w-2xl rounded-xl border border-brand-200 bg-brand-50/60 p-3 text-sm">
            <p className="text-brand-900">
              {sent.emailed ? `Invite emailed to ${sent.email}.` : `We couldn't email ${sent.email}.`} You can also send them this link:
            </p>
            <div className="mt-2 flex gap-2">
              <Input readOnly value={sent.link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
              <Button
                type="button"
                variant="secondary"
                onClick={async () => {
                  await navigator.clipboard?.writeText(sent.link).catch(() => undefined);
                  setCopied(true);
                }}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

interface KeyInfo {
  kid: string;
  publicKeyPem: string;
  active: boolean;
  status: "active" | "retired" | "revoked";
  createdAt: string;
  retiredAt: string | null;
  revokedAt: string | null;
  unitsSigned: number;
  unitsClaimed: number;
}

function SigningKeys() {
  const { brand } = useBrand();
  const api = useApi();
  const isOwner = brand.role === "owner";
  const { data, error, reload } = useData(() => api.get<{ keys: KeyInfo[] }>(`/brands/${brand.id}/keys`), [brand.id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<KeyInfo | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [showPem, setShowPem] = useState<string | null>(null);

  async function rotate() {
    if (
      !window.confirm(
        "Make a new signing key? New batches will use it. Codes you already printed keep working, so nothing needs reprinting.",
      )
    )
      return;
    setBusy(true);
    setActionError(null);
    try {
      await api.send("POST", `/brands/${brand.id}/keys/rotate`);
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't rotate the key");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(e: FormEvent) {
    e.preventDefault();
    if (!revoking) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.send("POST", `/brands/${brand.id}/keys/${revoking.kid}/revoke`, { confirm: confirmText.trim() });
      setRevoking(null);
      setConfirmText("");
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't revoke the key");
    } finally {
      setBusy(false);
    }
  }

  const tone = { active: "green", retired: "slate", revoked: "red" } as const;

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Signing keys</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Every code is signed with your brand's Ed25519 key. Rotate it now and then, or right away if you think it leaked. Old
            codes keep working after a rotation. Revoke an old key only if codes signed with it are being copied.
          </p>
        </div>
        {isOwner && (
          <Button variant="secondary" onClick={rotate} disabled={busy}>
            <RefreshCw size={15} /> Rotate key
          </Button>
        )}
      </div>
      <div className="mt-4 space-y-3">
        <ErrorNote message={error ?? actionError} />
        {!data ? (
          <Spinner />
        ) : (
          <Table head={["Key ID", "Status", "Codes signed", "Dates", ""]}>
            {data.keys.map((k) => (
              <tr key={k.kid}>
                <Td className="font-mono text-xs text-slate-900">{k.kid}</Td>
                <Td>
                  <Badge tone={tone[k.status]}>{k.status === "active" ? "Active" : k.status === "retired" ? "Retired" : "Revoked"}</Badge>
                </Td>
                <Td className="tabular-nums">
                  {k.unitsSigned.toLocaleString()}
                  <span className="text-xs text-slate-400"> · {k.unitsClaimed.toLocaleString()} claimed</span>
                </Td>
                <Td className="text-xs whitespace-nowrap text-slate-500">
                  Created {formatDate(k.createdAt)}
                  {k.retiredAt && <div>Retired {formatDate(k.retiredAt)}</div>}
                  {k.revokedAt && <div className="text-red-700">Revoked {formatDate(k.revokedAt)}</div>}
                </Td>
                <Td className="text-right whitespace-nowrap">
                  <Button variant="ghost" onClick={() => setShowPem(showPem === k.kid ? null : k.kid)}>
                    {showPem === k.kid ? "Hide" : "Public key"}
                  </Button>
                  {isOwner && k.status === "retired" && (
                    <Button
                      variant="ghost"
                      className="text-red-700"
                      onClick={() => {
                        setRevoking(k);
                        setConfirmText("");
                      }}
                    >
                      Revoke
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {showPem && (
          <pre className="overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs">{data?.keys.find((k) => k.kid === showPem)?.publicKeyPem}</pre>
        )}
        {revoking && (
          <form onSubmit={revoke} className="max-w-2xl space-y-3 rounded-xl border border-red-200 bg-red-50/60 p-4 text-sm">
            <p className="text-red-900">
              <strong>Revoke key {revoking.kid}?</strong> All {revoking.unitsSigned.toLocaleString()} codes signed with it will show
              "Not a genuine code" when scanned, including {(revoking.unitsSigned - revoking.unitsClaimed).toLocaleString()} that no one
              has claimed yet. This can't be undone.
            </p>
            <Field label={`Type ${revoking.kid} to confirm`}>
              <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} className="max-w-xs font-mono" autoFocus />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="danger" disabled={busy || confirmText.trim() !== revoking.kid}>
                Revoke key
              </Button>
              <Button type="button" variant="secondary" onClick={() => setRevoking(null)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}
