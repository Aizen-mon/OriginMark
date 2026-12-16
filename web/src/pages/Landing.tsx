import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Camera, MapPin, QrCode, ScanLine, ShieldAlert } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Card, Input } from "@/components/ui";
import { APP_NAME } from "@/config/app";
import { extractCode } from "@/lib/format";

export default function Landing() {
  const [code, setCode] = useState("");
  const navigate = useNavigate();

  function check(e: FormEvent) {
    e.preventDefault();
    const c = extractCode(code);
    if (c) navigate(`/s/${encodeURIComponent(c)}`);
  }

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
        <Logo />
        <div className="flex gap-2">
          <Link to="/scan">
            <Button>
              <Camera size={16} /> Scan
            </Button>
          </Link>
          <Link to="/app">
            <Button variant="secondary">Brand sign in</Button>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 pt-10 pb-20">
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight text-balance text-slate-900">
          Every unit you ship, provably yours.
        </h1>
        <p className="mt-4 max-w-xl text-lg text-slate-600">
          {APP_NAME} prints a unique signed code on every pack. Shoppers scan to check it's genuine, no app or login
          needed, and you see where copies show up.
        </p>

        <Link to="/scan" className="mt-8 inline-block">
          <Button className="px-5 py-3 text-base">
            <Camera size={18} /> Scan a product
          </Button>
        </Link>

        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {[
            { icon: QrCode, title: "One code per unit", text: "Each code is cryptographically signed, so it can't be guessed or minted by anyone else." },
            { icon: ScanLine, title: "Scan, claim, done", text: "The first buyer claims their pack. Anyone scanning a copy later gets a clear warning." },
            { icon: MapPin, title: "See the hotspots", text: "Duplicate scans are mapped by city so you know where counterfeits are being sold." },
          ].map(({ icon: Icon, title, text }) => (
            <Card key={title}>
              <Icon className="text-emerald-700" size={22} />
              <h3 className="mt-3 font-medium text-slate-900">{title}</h3>
              <p className="mt-1 text-sm text-slate-600">{text}</p>
            </Card>
          ))}
        </div>

        <Card className="mt-10 max-w-xl">
          <div className="flex items-center gap-2 font-medium text-slate-900">
            <ShieldAlert size={18} className="text-emerald-700" /> Have a code but can't scan it?
          </div>
          <form onSubmit={check} className="mt-3 flex gap-2">
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code or link" aria-label="Code" />
            <Button type="submit">Check</Button>
          </form>
        </Card>
      </main>
    </div>
  );
}
