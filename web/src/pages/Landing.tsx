import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import {
  ArrowRight,
  BadgeCheck,
  BellRing,
  Building2,
  Camera,
  FileDown,
  Gift,
  KeyRound,
  MapPin,
  Printer,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Star,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Input } from "@/components/ui";
import { extractCode } from "@/lib/format";

const steps = [
  {
    icon: Printer,
    title: "Print a code on every pack",
    text: "Create a batch and download print-ready labels. Each unit gets its own code, signed with your brand's private key.",
  },
  {
    icon: ScanLine,
    title: "Shoppers scan to verify",
    text: "Any phone camera works, no app or login. The first buyer claims the pack and unlocks your rewards.",
  },
  {
    icon: MapPin,
    title: "You see where fakes appear",
    text: "Copied codes get flagged the moment they're scanned somewhere else, with the city, time and a map.",
  },
];

const features = [
  { icon: KeyRound, title: "Codes that can't be forged", text: "Ed25519 signatures per unit. Nobody can mint a valid code without your key." },
  { icon: BellRing, title: "Duplicate alerts", text: "Know when one code shows up in two cities, or after a customer already claimed it." },
  { icon: MapPin, title: "Hotspot map", text: "See scans and suspicious activity by city, so you know which markets to act on." },
  { icon: Gift, title: "Rewards that drive claims", text: "Warranty, loyalty points or a lab report, unlocked only by the genuine buyer." },
  { icon: FileDown, title: "Works with your printer", text: "Upload batches by CSV, download A4 label sheets or a CSV of codes for any print vendor." },
  { icon: Building2, title: "A workspace per brand", text: "Run several brands with separate data, roles for your team, and nothing shared between them." },
];

/** Static illustration of the shopper's scan result, used in the hero. */
function PhonePreview() {
  return (
    <div className="relative mx-auto w-[290px]">
      <div className="absolute -inset-10 -z-10 rounded-full bg-brand-400/20 blur-3xl" />
      <div className="rounded-[2.6rem] border border-slate-300/70 bg-ink p-2.5 shadow-2xl shadow-slate-900/25">
        <div className="overflow-hidden rounded-[2.1rem] bg-slate-50">
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            <Logo small />
            <span className="text-[10px] font-medium text-slate-400">9:41</span>
          </div>
          <div className="space-y-2.5 px-3.5 pb-5">
            <div className="rounded-2xl bg-brand-700 p-4 text-white">
              <BadgeCheck size={26} />
              <div className="mt-2 text-[15px] font-semibold">Genuine product</div>
              <div className="mt-0.5 text-[11px] leading-snug text-brand-100">You're the first to scan this pack.</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] font-semibold text-slate-900">Claim this pack and unlock</div>
              <div className="mt-2 space-y-1.5 text-[11px] text-slate-700">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck size={12} className="text-brand-700" /> 12-month warranty
                </div>
                <div className="flex items-center gap-1.5">
                  <Star size={12} className="text-brand-700" /> 50 loyalty points
                </div>
              </div>
              <div className="mt-3 rounded-lg bg-brand-700 py-1.5 text-center text-[11px] font-medium text-white">Claim this pack</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[9px] font-semibold tracking-wider text-slate-400 uppercase">Your brand</div>
              <div className="text-[13px] font-semibold text-slate-900">Whey Protein Isolate 1 kg</div>
              <div className="mt-2 grid grid-cols-2 gap-y-1.5 text-[10px]">
                <span className="text-slate-500">Batch</span>
                <span className="font-medium text-slate-800">WPI-2612-A</span>
                <span className="text-slate-500">Best before</span>
                <span className="font-medium text-slate-800">May 2028</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="absolute -bottom-6 -left-24 hidden w-52 rounded-xl border border-amber-200 bg-white p-3 text-[11px] shadow-xl sm:block">
        <div className="flex items-center gap-1.5 font-semibold text-amber-700">
          <BellRing size={13} /> Duplicate alert
        </div>
        <div className="mt-1 leading-snug text-slate-600">Unit #1 claimed in Mumbai, scanned again in Delhi.</div>
      </div>
    </div>
  );
}

export default function Landing() {
  const [code, setCode] = useState("");
  const navigate = useNavigate();

  function check(e: FormEvent) {
    e.preventDefault();
    const c = extractCode(code);
    if (c) navigate(`/s/${encodeURIComponent(c)}`);
  }

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3.5">
          <Link to="/" aria-label="OriginMark home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-7 text-sm text-slate-600 md:flex">
            <a href="#how" className="hover:text-slate-900">
              How it works
            </a>
            <a href="#brands" className="hover:text-slate-900">
              For brands
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/app" className="hidden sm:block">
              <Button variant="ghost">Brand sign in</Button>
            </Link>
            <Link to="/scan">
              <Button>
                <Camera size={16} /> Scan
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(60rem_30rem_at_70%_-10%,var(--color-brand-50),transparent)]" />
          <div className="mx-auto grid max-w-6xl items-center gap-14 px-5 pt-14 pb-20 md:grid-cols-[1.1fr_1fr] md:pt-20">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-800">
                <ShieldCheck size={13} /> Product authentication for D2C brands
              </span>
              <h1 className="mt-5 text-4xl leading-[1.08] font-semibold tracking-tight text-balance text-ink sm:text-5xl">
                Every unit you ship, <span className="text-brand-700">provably yours.</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">
                OriginMark puts a unique signed code on every pack. Shoppers scan to check it's genuine, and you see
                exactly where copies show up.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/scan">
                  <Button size="lg">
                    <Camera size={18} /> Scan a product
                  </Button>
                </Link>
                <Link to="/app">
                  <Button size="lg" variant="secondary">
                    Protect your brand <ArrowRight size={16} />
                  </Button>
                </Link>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-500">
                <li className="flex items-center gap-1.5">
                  <Smartphone size={15} className="text-brand-700" /> No app for shoppers
                </li>
                <li className="flex items-center gap-1.5">
                  <KeyRound size={15} className="text-brand-700" /> Signed per unit
                </li>
                <li className="flex items-center gap-1.5">
                  <MapPin size={15} className="text-brand-700" /> City-level alerts
                </li>
              </ul>
            </div>
            <PhonePreview />
          </div>
        </section>

        <section id="how" className="border-y border-slate-200/70 bg-slate-50 py-20">
          <div className="mx-auto max-w-6xl px-5">
            <h2 className="text-sm font-semibold tracking-wide text-brand-700 uppercase">How it works</h2>
            <p className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-ink">
              From your packing line to your customer's phone in three steps.
            </p>
            <ol className="mt-10 grid gap-5 md:grid-cols-3">
              {steps.map(({ icon: Icon, title, text }, i) => (
                <li key={title} className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-700 text-white">
                      <Icon size={19} />
                    </span>
                    <span className="text-xs font-semibold text-slate-400">Step {i + 1}</span>
                  </div>
                  <h3 className="mt-4 font-semibold text-slate-900">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="brands" className="py-20">
          <div className="mx-auto max-w-6xl px-5">
            <h2 className="text-sm font-semibold tracking-wide text-brand-700 uppercase">For brands</h2>
            <p className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-ink">
              Stop counterfeits, and get to know your real customers.
            </p>
            <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {features.map(({ icon: Icon, title, text }) => (
                <div key={title}>
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-600/10">
                    <Icon size={19} />
                  </span>
                  <h3 className="mt-4 font-semibold text-slate-900">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 pb-20">
          <div className="mx-auto grid max-w-6xl items-center gap-8 rounded-3xl bg-ink px-8 py-12 md:grid-cols-[1.4fr_1fr] md:px-12">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Protect your next batch.</h2>
              <p className="mt-2 text-slate-300">Create a workspace, add a product and print your first codes in minutes.</p>
              <Link to="/app" className="mt-6 inline-block">
                <Button size="lg" className="bg-white !text-ink hover:bg-brand-50">
                  Get started <ArrowRight size={16} />
                </Button>
              </Link>
            </div>
            <form onSubmit={check} className="rounded-2xl bg-white/5 p-5 ring-1 ring-white/10">
              <div className="text-sm font-medium text-white">Have a code but no camera?</div>
              <div className="mt-3 flex gap-2">
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Paste the code or link"
                  aria-label="Code"
                  className="bg-white"
                />
                <Button type="submit">Check</Button>
              </div>
            </form>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200/70">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-slate-500">
          <Logo />
          <div className="flex gap-6">
            <Link to="/scan" className="hover:text-slate-900">
              Scan a product
            </Link>
            <Link to="/app" className="hover:text-slate-900">
              Brand sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
