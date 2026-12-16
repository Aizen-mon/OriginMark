import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { AlertTriangle, BadgeCheck, Ban, Camera, CheckCircle2, FileCheck2, Gift, MapPin, PackageX, ShieldCheck, ShieldX, Star } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Card, Input, Spinner, cx } from "@/components/ui";
import { ApiError, publicPost } from "@/lib/http";
import { getDeviceId } from "@/lib/device";
import { formatDate, formatDateTime, place, timeAgo } from "@/lib/format";
import type { ClaimResult, MyRewards, RewardOffer, ScanResult, ScanStatus } from "@/lib/types";
import { APP_NAME } from "@/config/app";

type Look = { tone: "good" | "warn" | "bad"; icon: typeof BadgeCheck; title: string; text: (r: ScanResult) => ReactNode };

const looks: Record<ScanStatus, Look> = {
  first_scan: {
    tone: "good",
    icon: BadgeCheck,
    title: "Genuine product",
    text: () => "You're the first person to scan this pack. Claim it so nobody else can use this code.",
  },
  repeat_scan: {
    tone: "good",
    icon: CheckCircle2,
    title: "Genuine code",
    text: (r) => `This code has been scanned ${r.unit?.scanCount ?? 0} times. Check the history below matches you.`,
  },
  claimed_by_you: {
    tone: "good",
    icon: BadgeCheck,
    title: "Genuine, and claimed by you",
    text: (r) => `You claimed this pack ${r.claim ? timeAgo(r.claim.claimedAt) : ""}.`,
  },
  already_claimed: {
    tone: "bad",
    icon: AlertTriangle,
    title: "This code was already claimed",
    text: (r) => (
      <>
        Someone claimed this pack{r.claim?.city ? ` in ${r.claim.city}` : ""} on {formatDateTime(r.claim?.claimedAt)}. If you
        just bought it, it may be a copy. Keep your receipt and contact {r.brand?.name ?? "the brand"}.
      </>
    ),
  },
  suspicious: {
    tone: "warn",
    icon: MapPin,
    title: "Scanned in several cities",
    text: () => "This code has been scanned in more than one city, which can mean it was copied. Check the history below.",
  },
  recalled: {
    tone: "bad",
    icon: PackageX,
    title: "This batch has been recalled",
    text: (r) => `${r.brand?.name ?? "The brand"} has recalled this batch. Please don't use it and contact the seller.`,
  },
  invalid: {
    tone: "bad",
    icon: ShieldX,
    title: "Not a genuine code",
    text: () => "This code wasn't issued by any brand on " + APP_NAME + ". The product may be counterfeit.",
  },
};

const toneCls = {
  good: "bg-emerald-700 text-white",
  warn: "bg-amber-500 text-white",
  bad: "bg-red-600 text-white",
};

export default function ScanPage() {
  const { code = "" } = useParams();
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // StrictMode mounts twice in development; only record one scan.
    if (started.current) return;
    started.current = true;
    publicPost<ScanResult>("/scans", { code, deviceId: getDeviceId() })
      .then(setResult)
      .catch((e) => setError(e instanceof ApiError && e.status === 429 ? "Too many scans from your network. Try again in a minute." : "We couldn't check this code right now. Please try again."));
  }, [code]);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="mx-auto flex max-w-md items-center justify-between px-5 py-4">
        <Link to="/">
          <Logo />
        </Link>
        <Link to="/scan">
          <Button variant="secondary" className="px-3 py-1.5">
            <Camera size={15} /> Scan another
          </Button>
        </Link>
      </header>
      <main className="mx-auto max-w-md space-y-4 px-5 pb-16">
        {!result && !error && (
          <Card className="flex items-center gap-3">
            <Spinner /> Checking this code…
          </Card>
        )}
        {error && (
          <Card className="flex items-center gap-3 text-red-700">
            <Ban size={18} /> {error}
          </Card>
        )}
        {result && <Result result={result} code={code} onClaimed={setResult} />}
      </main>
    </div>
  );
}

function Result({ result, code, onClaimed }: { result: ScanResult; code: string; onClaimed: (r: ScanResult) => void }) {
  const look = looks[result.status];
  const Icon = look.icon;
  return (
    <>
      <div className={cx("rounded-2xl p-5 shadow-sm", toneCls[look.tone])} role="status">
        <Icon size={30} />
        <h1 className="mt-2 text-xl font-semibold">{look.title}</h1>
        <p className="mt-1 text-sm opacity-95">{look.text(result)}</p>
      </div>

      {result.canClaim && result.status !== "already_claimed" && (
        <ClaimCard
          code={code}
          offer={result.rewards?.offer ?? null}
          phoneCapture={!!result.brand?.phoneCapture}
          onClaimed={(c) =>
            onClaimed({
              ...result,
              status: "claimed_by_you",
              claim: { claimedAt: c.claimedAt, city: c.city },
              canClaim: false,
              rewards: { offer: result.rewards?.offer ?? null, mine: c.rewards },
            })
          }
        />
      )}

      {result.status === "claimed_by_you" && result.rewards?.mine && (
        <MyRewardsCard
          code={code}
          mine={result.rewards.mine}
          offer={result.rewards.offer}
          onRegistered={(mine) => onClaimed({ ...result, rewards: { offer: result.rewards?.offer ?? null, mine } })}
        />
      )}

      {result.product && (
        <Card>
          <div className="flex gap-4">
            {result.product.imageUrl && (
              <img src={result.product.imageUrl} alt="" className="h-20 w-20 flex-none rounded-lg object-cover ring-1 ring-slate-200" referrerPolicy="no-referrer" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{result.brand?.name}</div>
              <h2 className="text-lg font-semibold text-slate-900">{result.product.name}</h2>
              {result.product.category && <div className="text-sm text-slate-500">{result.product.category}</div>}
            </div>
          </div>
          {result.product.description && <p className="mt-3 text-sm whitespace-pre-line text-slate-600">{result.product.description}</p>}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <Detail label="Batch" value={result.batch?.batchNumber} />
            <Detail label="Unit" value={result.unit ? `#${result.unit.seq}` : undefined} />
            <Detail label="Made" value={formatDate(result.batch?.mfgDate)} />
            <Detail label="Best before" value={formatDate(result.batch?.expiryDate)} />
            {Object.entries(result.product.attributes).map(([k, v]) => (
              <Detail key={k} label={k} value={v} />
            ))}
          </dl>
        </Card>
      )}

      {result.previousScans && result.previousScans.length > 0 && (
        <Card>
          <h3 className="text-sm font-medium text-slate-900">Earlier scans of this code</h3>
          <ul className="mt-3 space-y-2">
            {result.previousScans.map((s, i) => (
              <li key={i} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 text-slate-700">
                  <MapPin size={14} className="text-slate-400" /> {place(s.city, s.country)}
                </span>
                <span className="text-slate-500">{formatDateTime(s.at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="px-1 text-center text-xs text-slate-400">
        Verified by {APP_NAME}. We record the approximate city and time of each scan to spot copied codes.
      </p>
    </>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium break-words text-slate-800">{value || "—"}</dd>
    </div>
  );
}

function offerLines(offer: RewardOffer) {
  const lines: { icon: typeof Gift; text: string }[] = [];
  if (offer.warrantyMonths) lines.push({ icon: ShieldCheck, text: `${offer.warrantyMonths}-month warranty` });
  if (offer.loyaltyPoints) lines.push({ icon: Star, text: `${offer.loyaltyPoints} loyalty points` });
  if (offer.certificate) lines.push({ icon: FileCheck2, text: offer.certificate.label });
  return lines;
}

const needsPhone = (offer: RewardOffer | null) => !!offer && (offer.warrantyMonths > 0 || offer.loyaltyPoints > 0);

function PhoneConsent({
  phone,
  setPhone,
  consent,
  setConsent,
  required,
}: {
  phone: string;
  setPhone: (v: string) => void;
  consent: boolean;
  setConsent: (v: boolean) => void;
  required?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Input
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder={`Phone${required ? "" : " (optional)"}, e.g. +91 98765 43210`}
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        maxLength={25}
        required={required}
        aria-label="Phone number"
      />
      {phone.trim() && (
        <label className="flex items-start gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
          I agree the brand may store my number for warranty and rewards, and contact me about this product, offers and
          safety notices.
        </label>
      )}
    </div>
  );
}

function ClaimCard({
  code,
  offer,
  phoneCapture,
  onClaimed,
}: {
  code: string;
  offer: RewardOffer | null;
  phoneCapture: boolean;
  onClaimed: (claim: ClaimResult) => void;
}) {
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const perks = offer ? offerLines(offer) : [];

  async function claim(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { code, deviceId: getDeviceId() };
      if (phone.trim()) Object.assign(body, { phone: phone.trim(), consent });
      const res = await publicPost<{ claim: ClaimResult }>("/claims", body);
      onClaimed(res.claim);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't claim this pack");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h3 className="font-medium text-slate-900">{perks.length ? "Claim this pack and unlock" : "Claim this pack"}</h3>
      {perks.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {perks.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-2 text-sm text-slate-800">
              <Icon size={16} className="text-emerald-700" /> {text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-slate-600">Claiming marks this code as yours. If anyone scans a copy, they'll be warned.</p>
      )}
      <form onSubmit={claim} className="mt-4 space-y-3">
        {phoneCapture && (
          <>
            {needsPhone(offer) && <p className="text-xs text-slate-500">Add your phone to activate the warranty and collect points.</p>}
            <PhoneConsent phone={phone} setPhone={setPhone} consent={consent} setConsent={setConsent} />
          </>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy || (!!phone.trim() && !consent)}>
          {busy ? "Claiming…" : "Claim this pack"}
        </Button>
      </form>
    </Card>
  );
}

function MyRewardsCard({
  code,
  mine,
  offer,
  onRegistered,
}: {
  code: string;
  mine: MyRewards;
  offer: RewardOffer | null;
  onRegistered: (mine: MyRewards) => void;
}) {
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canRegister = !mine.registered && needsPhone(offer);
  const hasAnything = mine.warrantyUntil || mine.points || mine.certificate || canRegister;
  if (!hasAnything) return null;

  async function register(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await publicPost<{ rewards: MyRewards }>("/claims/register", { code, deviceId: getDeviceId(), phone: phone.trim(), consent });
      onRegistered(res.rewards);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't register");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h3 className="flex items-center gap-2 font-medium text-slate-900">
        <Gift size={18} className="text-emerald-700" /> Your rewards
      </h3>
      <ul className="mt-3 space-y-2 text-sm">
        {mine.warrantyUntil && (
          <li className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-emerald-700" /> Warranty active until <strong>{formatDate(mine.warrantyUntil)}</strong>
          </li>
        )}
        {mine.points > 0 && (
          <li className="flex items-center gap-2">
            <Star size={16} className="text-emerald-700" /> +{mine.points} points
            {mine.totalPoints !== null && <span className="text-slate-500">({mine.totalPoints} total)</span>}
          </li>
        )}
        {mine.certificate && (
          <li className="flex items-center gap-2">
            <FileCheck2 size={16} className="text-emerald-700" />
            <a href={mine.certificate.url} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline">
              {mine.certificate.label}
            </a>
          </li>
        )}
        {mine.registered && mine.phoneLast4 && <li className="text-xs text-slate-500">Registered to phone ending {mine.phoneLast4}</li>}
      </ul>
      {canRegister && (
        <form onSubmit={register} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
          <p className="text-sm text-slate-600">
            Add your phone to activate {offer?.warrantyMonths ? `your ${offer.warrantyMonths}-month warranty` : "your rewards"}
            {offer?.loyaltyPoints ? ` and collect ${offer.loyaltyPoints} points` : ""}.
          </p>
          <PhoneConsent phone={phone} setPhone={setPhone} consent={consent} setConsent={setConsent} required />
          {error && <p className="text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || !phone.trim() || !consent}>
            {busy ? "Saving…" : "Activate rewards"}
          </Button>
        </form>
      )}
    </Card>
  );
}
