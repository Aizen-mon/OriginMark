import { useState } from "react";
import { useClerk } from "@clerk/react";
import { Link, useNavigate, useParams } from "react-router";
import { MailCheck } from "lucide-react";
import { Button, Card, ErrorNote, Spinner } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { useApi, ApiError } from "@/lib/api";
import { useData } from "@/lib/useData";

interface InvitePreview {
  brandName: string;
  role: "admin" | "viewer";
  email: string;
  expired: boolean;
  accepted: boolean;
}

/** Landing page for an emailed invite link: shows the workspace and lets the signed-in user join. */
export default function InviteAccept() {
  const { token = "" } = useParams();
  const api = useApi();
  const navigate = useNavigate();
  const { signOut } = useClerk();
  const { data, error, loading } = useData(() => api.get<{ invite: InvitePreview }>(`/invites/${encodeURIComponent(token)}`), [token]);
  const [busy, setBusy] = useState(false);
  const [acceptError, setAcceptError] = useState<{ message: string; wrongEmail: boolean } | null>(null);
  const invite = data?.invite;

  async function accept() {
    setBusy(true);
    setAcceptError(null);
    try {
      const res = await api.send<{ brand: { id: string } }>("POST", `/invites/${encodeURIComponent(token)}/accept`);
      navigate(`/app/${res.brand.id}`, { replace: true });
    } catch (err) {
      setAcceptError({
        message: err instanceof Error ? err.message : "Couldn't accept the invite",
        wrongEmail: err instanceof ApiError && err.code === "invite_email_mismatch",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-slate-50 p-6">
      <Logo />
      <Card className="w-full max-w-md text-center">
        {loading && !data && <Spinner />}
        {error && (
          <div className="space-y-4">
            <ErrorNote message={error} />
            <Link to="/app" className="text-sm text-brand-700 underline">
              Go to your workspaces
            </Link>
          </div>
        )}
        {invite && (
          <div className="space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
              <MailCheck size={24} />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900">Join {invite.brandName}</h1>
              <p className="mt-1 text-sm text-slate-600">
                You've been invited as {invite.role === "admin" ? "an admin (manage products, batches and codes)" : "a viewer (see data only)"}.
                The invite was sent to {invite.email}.
              </p>
            </div>
            {invite.expired || invite.accepted ? (
              <ErrorNote message={invite.expired ? "This invite has expired. Ask for a new one." : "This invite was already used. Ask for a new one if you need it."} />
            ) : (
              <Button className="w-full" onClick={accept} disabled={busy}>
                {busy ? "Joining…" : `Join ${invite.brandName}`}
              </Button>
            )}
            {acceptError && (
              <div className="space-y-2">
                <ErrorNote message={acceptError.message} />
                {acceptError.wrongEmail && (
                  <button className="text-sm text-brand-700 underline" onClick={() => signOut({ redirectUrl: window.location.href })}>
                    Sign out and use another account
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
