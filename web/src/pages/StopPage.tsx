import { useState } from "react";
import { useParams } from "react-router";
import { BellOff, CheckCircle2 } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Card } from "@/components/ui";
import { publicPost } from "@/lib/http";

/** Where the stop link in a follow-up lands. One tap stops all follow-ups from that brand. */
export default function StopPage() {
  const { token = "" } = useParams();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function stop() {
    setState("busy");
    try {
      await publicPost("/optout", { token });
      setState("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't do that");
      setState("error");
    }
  }

  return (
    <div className="min-h-dvh bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-sm">
        <Logo />
        <Card className="mt-8">
          {state === "done" ? (
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 flex-none text-emerald-600" size={22} />
              <div>
                <h1 className="font-semibold text-slate-900">You won't get more messages</h1>
                <p className="mt-1 text-sm text-slate-600">Your warranty and points stay as they are.</p>
              </div>
            </div>
          ) : (
            <>
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-slate-700">
                <BellOff size={20} />
              </span>
              <h1 className="mt-4 text-lg font-semibold text-slate-900">Stop follow-up messages?</h1>
              <p className="mt-1 text-sm text-slate-600">
                The brand will stop sending you reminders and offers by SMS and WhatsApp. Your warranty and points stay as they are.
              </p>
              {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
              <Button className="mt-5 w-full" onClick={stop} disabled={state === "busy" || token === "test"}>
                {state === "busy" ? "Stopping…" : "Stop messages"}
              </Button>
              {token === "test" && <p className="mt-2 text-xs text-slate-500">This is the link from a test message, so it does nothing.</p>}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
