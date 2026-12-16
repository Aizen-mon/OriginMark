import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUp, Database, KeyRound, RotateCcw, Sparkles } from "lucide-react";
import { Button, Card, ErrorNote, PageHeader, Skeleton, Spinner, cx } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import type { InsightsReply, InsightsStatus } from "@/lib/types";
import { useBrand } from "./BrandLayout";

interface Turn {
  role: "user" | "assistant";
  content: string;
  toolCalls?: InsightsReply["toolCalls"];
  stopped?: InsightsReply["stopped"];
}

const SUGGESTIONS = [
  "Where are fakes rising this month?",
  "Which batches are being copied the most?",
  "Summarise the last 30 days for me.",
  "Is there a spike in warning scans this week?",
  "Which cities have the most claims?",
  "Which open alerts should I look at first?",
];

/** Plain-language names for what the assistant looked up, shown under each answer. */
const TOOL_LABEL: Record<string, string> = {
  get_overview: "overview",
  scans_by_location: "scans by location",
  warning_changes_by_location: "warning changes by city",
  scan_trend: "scan trend",
  list_alerts: "alerts",
  batch_stats: "batches",
  product_stats: "products",
  claims_summary: "claims",
};

// Model output is rendered as Markdown without raw HTML (react-markdown's default), so it can't inject markup.
const md: Components = {
  p: (p) => <p className="mb-2 last:mb-0" {...p} />,
  ul: (p) => <ul className="mb-2 list-disc space-y-0.5 pl-5 last:mb-0" {...p} />,
  ol: (p) => <ol className="mb-2 list-decimal space-y-0.5 pl-5 last:mb-0" {...p} />,
  strong: (p) => <strong className="font-semibold text-slate-900" {...p} />,
  h1: (p) => <h3 className="mb-1 font-semibold text-slate-900" {...p} />,
  h2: (p) => <h3 className="mb-1 font-semibold text-slate-900" {...p} />,
  h3: (p) => <h3 className="mb-1 font-semibold text-slate-900" {...p} />,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" className="text-brand-700 underline underline-offset-2">
      {children}
    </a>
  ),
  table: (p) => (
    <div className="mb-2 overflow-x-auto last:mb-0">
      <table className="min-w-full text-left text-[13px] tabular-nums" {...p} />
    </div>
  ),
  th: (p) => <th className="border-b border-slate-200 px-2 py-1 font-medium text-slate-500" {...p} />,
  td: (p) => <td className="border-b border-slate-100 px-2 py-1" {...p} />,
  code: (p) => <code className="rounded bg-slate-100 px-1 py-0.5 text-[12px]" {...p} />,
};

export default function Insights() {
  const { brand } = useBrand();
  const api = useApi();
  const status = useData(() => api.get<InsightsStatus>(`/brands/${brand.id}/insights/status`), [brand.id]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next: Turn[] = [...turns, { role: "user", content: q }];
    setTurns(next);
    setDraft("");
    setBusy(true);
    setError(null);
    try {
      // Only the text of earlier turns goes back; the server re-runs any lookups it needs.
      const res = await api.send<InsightsReply>("POST", `/brands/${brand.id}/insights/chat`, {
        messages: next.slice(-30).map(({ role, content }) => ({ role, content })),
      });
      setTurns([...next, { role: "assistant", content: res.reply, toolCalls: res.toolCalls, stopped: res.stopped }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't get an answer");
      // Give the question back so it can be retried.
      setTurns(turns);
      setDraft(q);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(draft);
    }
  }

  const header = (
    <PageHeader
      title="Ask OriginMark"
      subtitle={`Ask questions about ${brand.name}'s scans, alerts, claims, regions and batches. Answers come only from this workspace's data.`}
      actions={
        turns.length > 0 && (
          <Button variant="secondary" onClick={() => setTurns([])} disabled={busy}>
            <RotateCcw size={15} /> New chat
          </Button>
        )
      }
    />
  );

  if (status.loading && !status.data) {
    return (
      <>
        {header}
        <Skeleton className="h-64 w-full" />
      </>
    );
  }
  if (status.data && !status.data.enabled) {
    // Shown when the server has AI_PROVIDER=off, Ollama isn't running, or the model isn't pulled.
    return (
      <>
        {header}
        <Card className="flex items-start gap-3">
          <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-amber-50 text-amber-700">
            <KeyRound size={18} />
          </span>
          <div className="text-sm text-slate-600">
            <div className="font-medium text-slate-900">The assistant isn't ready yet</div>
            <p className="mt-1">{status.data.message}</p>
            <p className="mt-2 text-xs text-slate-500">It runs a free, open-source model on your own server with Ollama. Setup steps are in the README.</p>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <ErrorNote message={status.error} onRetry={status.reload} />
      <Card className="flex min-h-[28rem] flex-col p-0">
        <div className="flex-1 space-y-5 overflow-y-auto p-5" aria-live="polite">
          {turns.length === 0 && (
            <div className="flex flex-col items-center py-8 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
                <Sparkles size={22} />
              </span>
              <h2 className="mt-4 text-sm font-semibold text-slate-900">What would you like to know?</h2>
              <p className="mt-1 max-w-md text-sm text-slate-500">Try one of these, or ask in your own words.</p>
              <div className="mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void ask(s)}
                    className="rounded-full bg-white px-3 py-1.5 text-sm text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((t, i) => (
            <Message key={i} turn={t} />
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Spinner className="h-4 w-4" /> Looking through your data…
            </div>
          )}
          <div ref={endRef} />
        </div>
        <form onSubmit={onSubmit} className="border-t border-slate-200 p-3">
          {error && (
            <div className="mb-2">
              <ErrorNote message={error} />
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              maxLength={4000}
              placeholder="Ask about scans, fakes, regions, batches…"
              aria-label="Your question"
              className="max-h-40 min-h-[42px] flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
            />
            <Button type="submit" disabled={busy || !draft.trim()} aria-label="Send" className="h-[42px] w-[42px] !px-0">
              <ArrowUp size={18} />
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Answers come from {status.data?.enabled ? status.data.model : "an open-source model"} running on your own server. AI can be wrong, so check
            important numbers on the Dashboard and Alerts pages.
          </p>
        </form>
      </Card>
    </>
  );
}

function Message({ turn }: { turn: Turn }) {
  if (turn.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-brand-700 px-3.5 py-2 text-sm whitespace-pre-wrap text-white">{turn.content}</div>
      </div>
    );
  }
  const sources = [...new Set((turn.toolCalls ?? []).filter((c) => c.ok).map((c) => TOOL_LABEL[c.tool] ?? c.tool))];
  return (
    <div className="flex gap-3">
      <span className="grid h-7 w-7 flex-none place-items-center rounded-lg bg-brand-50 text-brand-700">
        <Sparkles size={14} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cx("text-sm leading-relaxed text-slate-700")}>
          <Markdown remarkPlugins={[remarkGfm]} components={md}>
            {turn.content}
          </Markdown>
        </div>
        {turn.stopped === "limit" && <p className="mt-1 text-xs text-amber-700">This answer may be incomplete. Try a narrower question.</p>}
        {sources.length > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-400">
            <Database size={12} /> Looked at: {sources.join(", ")}
          </p>
        )}
      </div>
    </div>
  );
}
