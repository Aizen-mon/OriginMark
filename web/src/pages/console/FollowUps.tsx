import { useState, type FormEvent } from "react";
import { CheckCircle2, MessageCircle, MessageSquareText, Pencil, Play, Plus, Send, Trash2, UserX, Users, XCircle } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorNote, Field, Input, PageHeader, Select, Stat, Table, TableSkeleton, Td, Textarea, cx } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDateTime } from "@/lib/format";
import type { FollowUpChannel, FollowUpRule, FollowUpsData, Product } from "@/lib/types";
import { useBrand } from "./BrandLayout";

type Draft = Omit<FollowUpRule, "id" | "sent" | "failed">;

const PRESETS: { label: string; draft: Omit<Draft, "channel"> }[] = [
  {
    label: "Thank you",
    draft: {
      name: "Thank you",
      enabled: false,
      trigger: "after_claim",
      days: 1,
      message: "Thanks for choosing {brand}! Your {product} is genuine and you have {points} points. Tips and offers: {link}",
      linkUrl: "",
      productIds: [],
      waTemplate: { name: "", contentSid: "", language: "en" },
    },
  },
  {
    label: "Reorder reminder",
    draft: {
      name: "Reorder reminder",
      enabled: false,
      trigger: "after_claim",
      days: 25,
      message: "Running low on {product}? Reorder from the official {brand} store and use your {points} points: {link}",
      linkUrl: "",
      productIds: [],
      waTemplate: { name: "", contentSid: "", language: "en" },
    },
  },
  {
    label: "Warranty ending",
    draft: {
      name: "Warranty ending",
      enabled: false,
      trigger: "before_warranty_end",
      days: 14,
      message: "Your {brand} warranty for {product} ends on {warranty_until}. Need help? {link}",
      linkUrl: "",
      productIds: [],
      waTemplate: { name: "", contentSid: "", language: "en" },
    },
  },
];

const SAMPLE = { product: "Whey Protein 1kg", brand: "", points: "150", link: "https://…", warranty_until: "30 Jan 2027" };

function preview(message: string, brandName: string, link: string) {
  const vars: Record<string, string> = { ...SAMPLE, brand: brandName, link: link || "" };
  return message.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

const when = (r: Pick<FollowUpRule, "trigger" | "days">) =>
  r.trigger === "after_claim"
    ? r.days === 0
      ? "Right after claim"
      : `${r.days} ${r.days === 1 ? "day" : "days"} after claim`
    : `${r.days} days before warranty ends`;

const channelLabel = (c: FollowUpChannel) => (c === "whatsapp" ? "WhatsApp" : "SMS");

export default function FollowUps() {
  const { brand, canEdit } = useBrand();
  const api = useApi();
  const { data, error, loading, reload } = useData(() => api.get<FollowUpsData>(`/brands/${brand.id}/followups`), [brand.id]);
  const products = useData(() => api.get<{ products: Product[] }>(`/brands/${brand.id}/products`), [brand.id]);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shown, setShown] = useState(10);

  const defaultChannel: FollowUpChannel = data?.provider?.channels.includes("whatsapp") && !data.provider.channels.includes("sms") ? "whatsapp" : "sms";

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setActionError(null);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (r: FollowUpRule) => {
    const { id, sent: _s, failed: _f, ...draft } = r;
    void _s;
    void _f;
    return act(() => api.send("PUT", `/brands/${brand.id}/followups/rules/${id}`, { ...draft, enabled: !r.enabled }));
  };

  const runNow = () =>
    act(async () => {
      const r = await api.send<{ sent: number; failed: number; waiting: number; skippedReason?: string }>("POST", `/brands/${brand.id}/followups/run`);
      setNote(
        r.skippedReason
          ? `Nothing sent: follow-ups only go out between 9 am and 8 pm (${data?.timeZone}).`
          : r.sent + r.failed === 0
            ? "Nothing is due right now."
            : `Sent ${r.sent} ${r.sent === 1 ? "message" : "messages"}${r.failed ? `, ${r.failed} failed` : ""}.${r.waiting ? ` ${r.waiting} will go later, so nobody gets two in two days.` : ""}`,
      );
    });

  return (
    <>
      <PageHeader
        title="Follow-ups"
        subtitle="Automatic SMS or WhatsApp messages to buyers who shared their number and agreed to hear from you: thank-yous, reorder nudges and warranty reminders."
        actions={
          canEdit &&
          data?.provider && (
            <Button variant="secondary" onClick={runNow} disabled={busy}>
              <Play size={16} /> Send due now
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <ErrorNote message={error ?? actionError} onRetry={error ? reload : undefined} />
        {note && <Card className="border-brand-200 bg-brand-50/60 text-sm text-brand-900">{note}</Card>}
        {loading && !data && <TableSkeleton />}
        {data && (
          <>
            {!data.provider ? (
              <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">
                Follow-ups are switched off on this server. Set MESSAGING_PROVIDER to twilio or meta to send them. You can still set them up now and
                switch them on later.
              </Card>
            ) : data.provider.name === "console" ? (
              <Card className="text-sm text-slate-600">
                Test mode: messages are written to the server log instead of being sent. Connect Twilio or WhatsApp before going live.
              </Card>
            ) : null}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Can be reached" value={data.summary.reachable.toLocaleString()} icon={Users} />
              <Stat label="Sent, last 30 days" value={data.summary.sent30.toLocaleString()} icon={Send} />
              <Stat label="Failed, last 30 days" value={data.summary.failed30.toLocaleString()} icon={XCircle} />
              <Stat label="Opted out" value={data.summary.optedOut.toLocaleString()} icon={UserX} />
            </div>

            {editing ? (
              <RuleForm
                key={editing.id ?? "new"}
                initial={editing.draft}
                providerChannels={data.provider?.channels ?? []}
                providerName={data.provider?.name ?? null}
                products={products.data?.products ?? []}
                busy={busy}
                error={actionError}
                onCancel={() => setEditing(null)}
                onSave={(d) =>
                  act(async () => {
                    if (editing.id) await api.send("PUT", `/brands/${brand.id}/followups/rules/${editing.id}`, d);
                    else await api.send("POST", `/brands/${brand.id}/followups/rules`, d);
                    setEditing(null);
                  }, "Saved.")
                }
              />
            ) : (
              <Card>
                <CardTitle
                  action={
                    canEdit && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {PRESETS.map((p) => (
                          <Button key={p.label} size="sm" variant="secondary" onClick={() => setEditing({ id: null, draft: { ...p.draft, channel: defaultChannel } })}>
                            <Plus size={14} /> {p.label}
                          </Button>
                        ))}
                      </div>
                    )
                  }
                >
                  Your follow-ups
                </CardTitle>
                {data.rules.length === 0 ? (
                  <EmptyState icon={MessageCircle} title="No follow-ups yet">
                    Start from one of the templates above. Each buyer gets at most one message every two days, only between 9 am and 8 pm, and every
                    message has a link to stop them.
                  </EmptyState>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {data.rules.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-start gap-3 py-3">
                        <span className={cx("mt-0.5 grid h-9 w-9 flex-none place-items-center rounded-xl", r.channel === "whatsapp" ? "bg-emerald-50 text-emerald-700" : "bg-sky-50 text-sky-700")}>
                          {r.channel === "whatsapp" ? <MessageCircle size={18} /> : <MessageSquareText size={18} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-slate-900">{r.name}</span>
                            <Badge tone={r.enabled ? "green" : "slate"}>{r.enabled ? "On" : "Paused"}</Badge>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {channelLabel(r.channel)} · {when(r)}
                            {r.productIds.length > 0 && ` · ${r.productIds.length} ${r.productIds.length === 1 ? "product" : "products"}`} · {r.sent} sent
                            {r.failed > 0 && <span className="text-red-700"> · {r.failed} failed</span>}
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">{preview(r.message, brand.name, r.linkUrl)}</p>
                        </div>
                        {canEdit && (
                          <div className="flex gap-1">
                            <Button size="sm" variant={r.enabled ? "secondary" : "primary"} disabled={busy} onClick={() => toggle(r)}>
                              {r.enabled ? "Pause" : "Turn on"}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label="Edit"
                              onClick={() => {
                                const { id, sent: _s, failed: _f, ...draft } = r;
                                void _s;
                                void _f;
                                setEditing({ id, draft });
                              }}
                            >
                              <Pencil size={14} />
                            </Button>
                            <TestSend ruleId={r.id} />
                            <Button size="sm" variant="ghost" aria-label="Delete" disabled={busy} onClick={() => act(() => api.send("DELETE", `/brands/${brand.id}/followups/rules/${r.id}`), "Deleted.")}>
                              <Trash2 size={14} />
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}

            <div>
              <h2 className="mb-2 text-sm font-semibold text-slate-900">Recent messages</h2>
              {data.recent.length === 0 ? (
                <Card className="text-sm text-slate-500">Nothing sent yet.</Card>
              ) : (
                <Table head={["When", "Follow-up", "To", "Channel", "Status"]}>
                  {data.recent.slice(0, shown).map((s) => (
                    <tr key={s.id}>
                      <Td className="whitespace-nowrap">{formatDateTime(s.at)}</Td>
                      <Td>{s.ruleName}</Td>
                      <Td className="font-mono text-xs">{s.phone ?? "—"}</Td>
                      <Td>{channelLabel(s.channel)}</Td>
                      <Td>
                        {s.status === "sent" ? (
                          <span className="inline-flex items-center gap-1 text-brand-700">
                            <CheckCircle2 size={14} /> Sent
                          </span>
                        ) : s.status === "failed" ? (
                          <span className="text-red-700" title={s.error ?? undefined}>
                            Failed{s.error ? `: ${s.error.slice(0, 80)}` : ""}
                          </span>
                        ) : (
                          "Sending…"
                        )}
                      </Td>
                    </tr>
                  ))}
                </Table>
              )}
              {data.recent.length > shown && (
                <div className="mt-3 text-center">
                  <Button variant="secondary" onClick={() => setShown(50)}>
                    Show more
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function TestSend({ ruleId }: { ruleId: string }) {
  const { brand } = useBrand();
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [state, setState] = useState<string | null>(null);
  if (!open)
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Send size={14} /> Test
      </Button>
    );
  return (
    <form
      className="flex w-full basis-full items-center gap-2 sm:basis-auto"
      onSubmit={async (e) => {
        e.preventDefault();
        setState("Sending…");
        try {
          await api.send("POST", `/brands/${brand.id}/followups/rules/${ruleId}/test`, { phone });
          setState("Sent");
        } catch (err) {
          setState(err instanceof Error ? err.message : "Failed");
        }
      }}
    >
      <Input className="w-44" placeholder="+91 your number" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
      <Button size="sm" type="submit" disabled={!phone.trim()}>
        Send test
      </Button>
      {state && <span className="text-xs text-slate-500">{state}</span>}
    </form>
  );
}

function RuleForm({
  initial,
  providerChannels,
  providerName,
  products,
  busy,
  error,
  onCancel,
  onSave,
}: {
  initial: Draft;
  providerChannels: FollowUpChannel[];
  providerName: string | null;
  products: Product[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (d: Draft) => void;
}) {
  const { brand } = useBrand();
  const [d, setD] = useState<Draft>(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const unsupported = !providerChannels.includes(d.channel);
  const text = preview(d.message, brand.name, d.linkUrl);

  function submit(e: FormEvent) {
    e.preventDefault();
    onSave({ ...d, enabled: d.enabled && !unsupported });
  }

  return (
    <Card>
      <CardTitle>{initial.name ? `Follow-up: ${initial.name}` : "New follow-up"}</CardTitle>
      <form onSubmit={submit} className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input value={d.name} onChange={(e) => set("name", e.target.value)} maxLength={80} required />
            </Field>
            <Field label="Send by" hint={unsupported ? "This server can't send this channel yet, so it will be saved paused." : undefined}>
              <Select value={d.channel} onChange={(e) => set("channel", e.target.value as FollowUpChannel)}>
                <option value="sms">SMS</option>
                <option value="whatsapp">WhatsApp</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="When">
              <Select value={d.trigger} onChange={(e) => set("trigger", e.target.value as Draft["trigger"])}>
                <option value="after_claim">Days after the buyer claims</option>
                <option value="before_warranty_end">Days before the warranty ends</option>
              </Select>
            </Field>
            <Field label="Days">
              <Input type="number" min={0} max={730} value={d.days} onChange={(e) => set("days", Math.max(0, Math.min(730, Number(e.target.value) || 0)))} />
            </Field>
          </div>
          <Field label="Message" hint="Placeholders: {product} {brand} {points} {link} {warranty_until}. A stop link is added at the end automatically.">
            <Textarea rows={4} maxLength={480} value={d.message} onChange={(e) => set("message", e.target.value)} required />
          </Field>
          <Field label="Link for {link}" hint="Your store, a reorder page or a how-to video. Must start with https://">
            <Input value={d.linkUrl} onChange={(e) => set("linkUrl", e.target.value)} placeholder="https://" maxLength={500} />
          </Field>
          {products.length > 1 && (
            <Field label="Only for these products" hint="Leave all unticked to include every product.">
              <div className="flex flex-wrap gap-2">
                {products.map((p) => {
                  const on = d.productIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => set("productIds", on ? d.productIds.filter((x) => x !== p.id) : [...d.productIds, p.id])}
                      className={cx("rounded-full px-3 py-1 text-xs ring-1 ring-inset", on ? "bg-slate-900 text-white ring-slate-900" : "text-slate-700 ring-slate-200")}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
          {d.channel === "whatsapp" && (
            <div className="space-y-3 rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-slate-600">
                WhatsApp only lets businesses start a chat with a template Meta has approved. Create it with these variables in order: {"{{1}}"} product,{" "}
                {"{{2}}"} brand, {"{{3}}"} points, {"{{4}}"} link, {"{{5}}"} stop link.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={providerName === "twilio" ? "Template name (optional)" : "Template name"}>
                  <Input value={d.waTemplate.name} onChange={(e) => set("waTemplate", { ...d.waTemplate, name: e.target.value })} placeholder="reorder_reminder" />
                </Field>
                <Field label="Twilio Content SID">
                  <Input value={d.waTemplate.contentSid} onChange={(e) => set("waTemplate", { ...d.waTemplate, contentSid: e.target.value })} placeholder="HX…" />
                </Field>
                <Field label="Language">
                  <Input value={d.waTemplate.language} onChange={(e) => set("waTemplate", { ...d.waTemplate, language: e.target.value })} />
                </Field>
              </div>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={d.enabled && !unsupported} disabled={unsupported} onChange={(e) => set("enabled", e.target.checked)} />
            Turn on now
          </label>
          <ErrorNote message={error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
        <div>
          <div className="text-xs font-medium text-slate-500">Preview</div>
          <div className="mt-2 rounded-2xl bg-[#e7ffdb] p-3 text-sm whitespace-pre-line text-slate-800 shadow-xs">
            {text}
            {"\n"}
            <span className="text-slate-500">Stop messages: https://…/stop/…</span>
          </div>
          {d.channel === "sms" && (
            <div className="mt-1 text-xs text-slate-500">
              About {Math.ceil((text.length + 60) / 153)} SMS {Math.ceil((text.length + 60) / 153) === 1 ? "part" : "parts"} per message
            </div>
          )}
        </div>
      </form>
    </Card>
  );
}
