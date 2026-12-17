import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  Camera,
  CheckCircle2,
  FileCheck2,
  Gift,
  Mail,
  MapPin,
  PackageX,
  ShieldCheck,
  Phone,
  ShieldX,
  Star,
} from "lucide-react";
import { Logo, LogoMark } from "@/components/Logo";
import { PurchaseReportCard } from "@/components/PurchaseReport";
import { Button, Card, Input, Skeleton, Spinner, cx } from "@/components/ui";
import { ApiError, publicPost } from "@/lib/http";
import { getDeviceId } from "@/lib/device";
import { formatDate, formatDateTime, place, timeAgo } from "@/lib/format";
import type { ClaimResult, MyRewards, RewardOffer, ScanResult, ScanStatus, Verification } from "@/lib/types";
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
        Someone claimed this pack{r.claim?.city ? ` in ${r.claim.city}` : ""} on {formatDateTime(r.claim?.claimedAt)}. If you just bought
        it, it may be a copy. Keep your receipt and contact {r.brand?.name ?? "the brand"}.
      </>
    ),
  },
  suspicious: {
    tone: "warn",
    icon: MapPin,
    title: "This code may be copied",
    text: () =>
      "Genuine packs rarely show this scan pattern, such as several cities or two far-apart places within minutes. Check the history below.",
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
    text: (r) =>
      r.reason === "revoked_key"
        ? "The brand has withdrawn the key this code was signed with, so it can no longer be trusted. The label may have been copied."
        : "This code wasn't issued by any brand on " + APP_NAME + ". The product may be counterfeit.",
  },
};

const toneCls = {
  good: { band: "bg-brand-700", ring: "bg-white/15 ring-white/25", sub: "text-brand-50" },
  warn: { band: "bg-amber-500", ring: "bg-white/20 ring-white/30", sub: "text-amber-50" },
  bad: { band: "bg-red-600", ring: "bg-white/15 ring-white/25", sub: "text-red-50" },
};

const adviceFor: Partial<Record<ScanStatus, string[]>> = {
  invalid: ["Don't use the product", "Keep the receipt and packaging", "Report the seller to the brand"],
  already_claimed: ["Keep your receipt", "Check the seal and packaging", "Contact the brand with where you bought it"],
  suspicious: [
    "Check the seal and packaging",
    "Compare with the earlier scans below",
    "Buy from the brand's own store or authorised sellers",
  ],
  recalled: ["Stop using the product", "Contact the seller for a refund or replacement"],
};

function Shell({ tone, children }: { tone?: keyof typeof toneCls; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <div className={cx("transition-colors", tone ? toneCls[tone].band : "bg-white")}>
        <header className="mx-auto flex max-w-md items-center justify-between px-5 py-4">
          <Link to="/" aria-label="OriginMark home">
            <Logo invert={!!tone} />
          </Link>
          <Link to="/scan">
            <Button size="sm" variant={tone ? "dark" : "secondary"} className={tone ? "bg-black/20 hover:bg-black/30" : undefined}>
              <Camera size={14} /> Scan another
            </Button>
          </Link>
        </header>
      </div>
      {children}
    </div>
  );
}

export default function ScanPage() {
  const { code = "" } = useParams();
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);

  useEffect(() => {
    // StrictMode mounts twice in development; only record one scan per attempt.
    if (started.current === attempt) return;
    started.current = attempt;
    setError(null);
    publicPost<ScanResult>("/scans", { code, deviceId: getDeviceId() })
      .then(setResult)
      .catch((e) =>
        setError(
          e instanceof ApiError && e.status === 429
            ? "Too many scans from your network. Try again in a minute."
            : "We couldn't check this code right now. Check your connection and try again.",
        ),
      );
  }, [code, attempt]);

  if (error) {
    return (
      <Shell>
        <main className="mx-auto max-w-md px-5 pt-4 pb-16">
          <Card className="text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-500">
              <Ban size={22} />
            </span>
            <p className="mt-3 text-sm text-slate-700">{error}</p>
            <Button className="mt-4" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </Card>
        </main>
      </Shell>
    );
  }

  if (!result) {
    return (
      <Shell>
        <main className="mx-auto max-w-md space-y-4 px-5 pt-4 pb-16" aria-busy="true">
          <div className="rounded-3xl bg-white p-6 shadow-xs ring-1 ring-slate-200/80">
            <div className="flex items-center gap-3 text-sm text-slate-600">
              <Spinner /> Checking this code…
            </div>
            <Skeleton className="mt-5 h-6 w-2/3" />
            <Skeleton className="mt-2 h-4 w-full" />
          </div>
          <div className="rounded-3xl bg-white p-6 shadow-xs ring-1 ring-slate-200/80">
            <div className="flex gap-4">
              <Skeleton className="h-16 w-16 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="h-5 w-3/4" />
              </div>
            </div>
          </div>
        </main>
      </Shell>
    );
  }

  const look = looks[result.status];
  return (
    <Shell tone={look.tone}>
      <Result result={result} code={code} onClaimed={setResult} />
    </Shell>
  );
}

function ProductThumb({ name, imageUrl }: { name: string; imageUrl?: string }) {
  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt=""
        className="h-16 w-16 flex-none rounded-2xl object-cover ring-1 ring-slate-200"
        referrerPolicy="no-referrer"
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span className="grid h-16 w-16 flex-none place-items-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-lg font-semibold text-white">
      {initials}
    </span>
  );
}

type Pending = { verification: NonNullable<ClaimResult["verification"]>; phone: string } | null;

function Result({ result, code, onClaimed }: { result: ScanResult; code: string; onClaimed: (r: ScanResult) => void }) {
  const [pending, setPending] = useState<Pending>(null);
  const look = looks[result.status];
  const tone = toneCls[look.tone];
  const Icon = look.icon;
  const advice = adviceFor[result.status];
  return (
    <>
      <div className={cx("pb-16", tone.band)}>
        <div className="mx-auto max-w-md px-5 pt-3 text-white" role="status">
          <span className={cx("grid h-14 w-14 place-items-center rounded-2xl ring-1", tone.ring)}>
            <Icon size={30} />
          </span>
          <h1 className="mt-4 text-[26px] leading-tight font-semibold tracking-tight">{look.title}</h1>
          <p className={cx("mt-2 text-[15px] leading-relaxed", tone.sub)}>{look.text(result)}</p>
        </div>
      </div>

      <main className="relative mx-auto -mt-10 max-w-md space-y-4 px-4 pb-14">
        {advice && (
          <Card className="border-transparent shadow-lg shadow-slate-900/5">
            <h3 className="text-sm font-semibold text-slate-900">What to do</h3>
            <ul className="mt-3 space-y-2">
              {advice.map((a) => (
                <li key={a} className="flex items-start gap-2.5 text-sm text-slate-700">
                  <span className={cx("mt-1.5 h-1.5 w-1.5 flex-none rounded-full", look.tone === "warn" ? "bg-amber-500" : "bg-red-500")} />
                  {a}
                </li>
              ))}
            </ul>
            {(result.brand?.support?.email || result.brand?.support?.phone) && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
                {result.brand.support.phone && (
                  <a
                    href={`tel:${result.brand.support.phone.replace(/[^+0-9]/g, "")}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white"
                  >
                    <Phone size={15} /> Call {result.brand.name}
                  </a>
                )}
                {result.brand.support.email && (
                  <a
                    href={`mailto:${result.brand.support.email}?subject=${encodeURIComponent(`Scan problem: batch ${result.batch?.batchNumber ?? ""}, unit #${result.unit?.seq ?? ""}`)}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-800"
                  >
                    <Mail size={15} /> Email support
                  </a>
                )}
              </div>
            )}
          </Card>
        )}

        {result.unit && (result.status === "suspicious" || result.status === "already_claimed") && <PurchaseReportCard code={code} urgent brandName={result.brand?.name} />}

        {result.canClaim && result.status !== "already_claimed" && (
          <ClaimCard
            code={code}
            offer={result.rewards?.offer ?? null}
            phoneCapture={!!result.brand?.phoneCapture}
            onClaimed={(c, phone) => {
              if (c.verification) setPending({ verification: c.verification, phone });
              onClaimed({
                ...result,
                status: "claimed_by_you",
                claim: { claimedAt: c.claimedAt, city: c.city },
                canClaim: false,
                rewards: { offer: result.rewards?.offer ?? null, mine: c.rewards },
              });
            }}
          />
        )}

        {result.status === "claimed_by_you" && result.rewards?.mine && (
          <MyRewardsCard
            code={code}
            mine={result.rewards.mine}
            offer={result.rewards.offer}
            pending={pending}
            setPending={setPending}
            onRegistered={(mine) => {
              setPending(null);
              onClaimed({ ...result, rewards: { offer: result.rewards?.offer ?? null, mine } });
            }}
          />
        )}

        {result.product && (
          <Card
            className={advice || result.canClaim || result.rewards?.mine ? undefined : "border-transparent shadow-lg shadow-slate-900/5"}
          >
            <div className="flex items-center gap-4">
              <ProductThumb name={result.product.name} imageUrl={result.product.imageUrl} />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{result.brand?.name}</div>
                <h2 className="text-lg leading-snug font-semibold text-slate-900">{result.product.name}</h2>
                {result.product.category && <div className="text-sm text-slate-500">{result.product.category}</div>}
              </div>
            </div>
            {result.product.description && (
              <p className="mt-4 text-sm leading-relaxed whitespace-pre-line text-slate-600">{result.product.description}</p>
            )}
            <dl className="mt-4 divide-y divide-slate-100 rounded-xl bg-slate-50 px-4 text-sm">
              <Detail label="Batch" value={result.batch?.batchNumber} />
              <Detail label="Unit" value={result.unit ? `#${result.unit.seq}` : undefined} />
              <Detail label="Manufactured" value={result.batch?.mfgDate ? formatDate(result.batch.mfgDate) : undefined} />
              <Detail label="Best before" value={result.batch?.expiryDate ? formatDate(result.batch.expiryDate) : undefined} />
              {Object.entries(result.product.attributes).map(([k, v]) => (
                <Detail key={k} label={k} value={v} />
              ))}
            </dl>
          </Card>
        )}

        {result.unit && ["first_scan", "repeat_scan", "claimed_by_you"].includes(result.status) && <PurchaseReportCard code={code} urgent={false} brandName={result.brand?.name} />}

        {result.previousScans && result.previousScans.length > 0 && (
          <Card>
            <h3 className="text-sm font-semibold text-slate-900">Scan history</h3>
            <p className="mt-0.5 text-xs text-slate-500">Earlier scans of this exact code, newest first.</p>
            <ol className="mt-4">
              {result.previousScans.map((s, i, all) => (
                <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                  {i < all.length - 1 && <span className="absolute top-5 left-[7px] h-full w-px bg-slate-200" />}
                  <span className="mt-1 h-[15px] w-[15px] flex-none rounded-full border-2 border-white bg-slate-300 ring-1 ring-slate-300" />
                  <div className="flex min-w-0 flex-1 items-baseline justify-between gap-3 text-sm">
                    <span className="flex items-center gap-1.5 font-medium text-slate-800">
                      <MapPin size={13} className="text-slate-400" /> {place(s.city, s.country)}
                    </span>
                    <span className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(s.at)}</span>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        )}

        <div className="flex flex-col items-center gap-2 pt-4 text-center">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <LogoMark className="h-4 w-4" /> Protected by {APP_NAME}
          </span>
          <p className="max-w-xs text-[11px] leading-relaxed text-slate-400">
            We record the approximate city and time of each scan to spot copied codes. We never see your exact location.
          </p>
        </div>
      </main>
    </>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4 py-2.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium break-words text-slate-800">{value}</dd>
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
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />I agree the brand may
          store my number for warranty and rewards, and contact me about this product, offers and safety notices.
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
  onClaimed: (claim: ClaimResult, phone: string) => void;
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
      onClaimed(res.claim, phone.trim());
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
              <Icon size={16} className="text-brand-700" /> {text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-slate-600">Claiming marks this code as yours. If anyone scans a copy, they'll be warned.</p>
      )}
      <form onSubmit={claim} className="mt-4 space-y-3">
        {phoneCapture && (
          <>
            {needsPhone(offer) && (
              <p className="text-xs text-slate-500">
                Add your phone to{" "}
                {[offer?.warrantyMonths ? "activate the warranty" : "", offer?.loyaltyPoints ? "collect points" : ""]
                  .filter(Boolean)
                  .join(" and ")}
                .
              </p>
            )}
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
  pending,
  setPending,
  onRegistered,
}: {
  code: string;
  mine: MyRewards;
  offer: RewardOffer | null;
  pending: Pending;
  setPending: (p: Pending) => void;
  onRegistered: (mine: MyRewards) => void;
}) {
  const [phone, setPhone] = useState(pending?.phone ?? "");
  const [consent, setConsent] = useState(!!pending);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(pending && "error" in pending.verification ? pending.verification.error : null);
  const verifying = pending && "challengeId" in pending.verification ? pending.verification : null;
  const canRegister = !mine.registered && (needsPhone(offer) || !!pending);
  const hasAnything = mine.warrantyUntil || mine.points || mine.certificate || canRegister;
  if (!hasAnything) return null;

  async function register(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await publicPost<{ rewards?: MyRewards; verification?: Verification }>("/claims/register", {
        code,
        deviceId: getDeviceId(),
        phone: phone.trim(),
        consent,
      });
      if (res.verification) setPending({ verification: res.verification, phone: phone.trim() });
      else if (res.rewards) onRegistered(res.rewards);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't register");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <h3 className="flex items-center gap-2 font-medium text-slate-900">
        <Gift size={18} className="text-brand-700" /> Your rewards
      </h3>
      <ul className="mt-3 space-y-2 text-sm">
        {mine.warrantyUntil && (
          <li className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-brand-700" /> Warranty active until <strong>{formatDate(mine.warrantyUntil)}</strong>
          </li>
        )}
        {mine.points > 0 && (
          <li className="flex items-center gap-2">
            <Star size={16} className="text-brand-700" /> +{mine.points} points
            {mine.totalPoints !== null && <span className="text-slate-500">({mine.totalPoints} total)</span>}
          </li>
        )}
        {mine.certificate && (
          <li className="flex items-center gap-2">
            <FileCheck2 size={16} className="text-brand-700" />
            <a href={mine.certificate.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
              {mine.certificate.label}
            </a>
          </li>
        )}
        {mine.registered && mine.phoneLast4 && <li className="text-xs text-slate-500">Registered to phone ending {mine.phoneLast4}</li>}
      </ul>
      {canRegister && verifying && (
        <OtpForm
          code={code}
          verification={verifying}
          onVerified={onRegistered}
          onResend={() => register()}
          resending={busy}
          resendError={error}
          onChangeNumber={() => {
            setPending(null);
            setError(null);
          }}
        />
      )}
      {canRegister && !verifying && (
        <form onSubmit={register} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
          <p className="text-sm text-slate-600">
            Add your phone to activate {offer?.warrantyMonths ? `your ${offer.warrantyMonths}-month warranty` : "your rewards"}
            {offer?.loyaltyPoints ? ` and collect ${offer.loyaltyPoints} points` : ""}.
          </p>
          <PhoneConsent phone={phone} setPhone={setPhone} consent={consent} setConsent={setConsent} required />
          {error && <p className="text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || !phone.trim() || !consent}>
            {busy ? "Sending code…" : "Activate rewards"}
          </Button>
        </form>
      )}
    </Card>
  );
}

/** Six-digit code entry, with a resend timer. */
function OtpForm({
  code,
  verification,
  onVerified,
  onResend,
  resending,
  resendError,
  onChangeNumber,
}: {
  code: string;
  verification: Verification;
  onVerified: (mine: MyRewards) => void;
  onResend: () => void;
  resending: boolean;
  resendError: string | null;
  onChangeNumber: () => void;
}) {
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(verification.resendAfterSeconds);

  useEffect(() => {
    setWait(verification.resendAfterSeconds);
    setOtp("");
    setError(null);
    const t = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(t);
  }, [verification.challengeId, verification.resendAfterSeconds]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await publicPost<{ rewards: MyRewards }>("/claims/verify", {
        code,
        deviceId: getDeviceId(),
        challengeId: verification.challengeId,
        otp,
      });
      onVerified(res.rewards);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't check the code");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
      <p className="text-sm text-slate-700">
        Enter the 6-digit code we texted to the phone ending <strong>{verification.phoneLast4}</strong>.
      </p>
      {verification.devCode && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Test mode: no text was sent. Your code is <span className="font-mono font-semibold">{verification.devCode}</span>.
        </p>
      )}
      <Input
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        placeholder="123456"
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
        aria-label="6-digit code"
        className="text-center font-mono text-lg tracking-[0.4em]"
        autoFocus
      />
      {(error || resendError) && <p className="text-sm text-red-700">{error || resendError}</p>}
      <Button type="submit" className="w-full" disabled={busy || otp.length !== 6}>
        {busy ? "Checking…" : "Verify and activate"}
      </Button>
      <div className="flex items-center justify-between text-xs">
        <button type="button" className="text-slate-500 underline" onClick={onChangeNumber}>
          Use a different number
        </button>
        <button
          type="button"
          className="text-brand-700 underline disabled:text-slate-400 disabled:no-underline"
          disabled={wait > 0 || resending}
          onClick={onResend}
        >
          {resending ? "Sending…" : wait > 0 ? `Resend in ${wait}s` : "Resend code"}
        </button>
      </div>
    </form>
  );
}
