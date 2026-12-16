import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Camera, CameraOff, ImageUp, Keyboard, RefreshCw, ShieldAlert } from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, Card, Input, Spinner, cx } from "@/components/ui";
import { codeFromQrText, createQrReader, readQrFromFile } from "@/lib/qr";

type CamState =
  | { kind: "starting" }
  | { kind: "live" }
  | { kind: "error"; message: string }
  | { kind: "stopped" };

const SCAN_INTERVAL_MS = 150;

function cameraError(err: unknown): string {
  if (!window.isSecureContext) {
    return "The camera only works on a secure (https) page. Upload a photo of the code instead, or open this site over https.";
  }
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera access was blocked. Allow camera access for this site in your browser settings, or upload a photo instead.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera found on this device. Upload a photo or type the code.";
  if (name === "NotReadableError") return "Your camera is busy in another app. Close it and try again.";
  return "Couldn't start the camera. Upload a photo or type the code instead.";
}

export default function Scanner() {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cam, setCam] = useState<CamState>({ kind: "starting" });
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [hasMultipleCams, setHasMultipleCams] = useState(false);
  const [notOurs, setNotOurs] = useState(false);
  const [manual, setManual] = useState("");
  const [fileBusy, setFileBusy] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [attempt, setAttempt] = useState(0);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const found = useCallback(
    (text: string): boolean => {
      const code = codeFromQrText(text);
      if (!code) {
        setNotOurs(true);
        return false;
      }
      navigator.vibrate?.(60);
      stop();
      navigate(`/s/${encodeURIComponent(code)}`);
      return true;
    },
    [navigate, stop],
  );

  // Start the camera and read frames until a code is found.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number | undefined;

    async function start() {
      setCam({ kind: "starting" });
      if (!navigator.mediaDevices?.getUserMedia) {
        setCam({ kind: "error", message: cameraError(new Error("unsupported")) });
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        setCam({ kind: "live" });
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        setHasMultipleCams(devices.filter((d) => d.kind === "videoinput").length > 1);

        const read = await createQrReader();
        const tick = async () => {
          if (cancelled) return;
          if (video.readyState >= 2) {
            const text = await read(video).catch(() => null);
            if (text && found(text)) return;
          }
          timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
        };
        void tick();
      } catch (err) {
        if (!cancelled) setCam({ kind: "error", message: cameraError(err) });
      }
    }

    void start();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing, enabled, attempt]);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setFileBusy(true);
    setFileError(null);
    setNotOurs(false);
    try {
      const text = await readQrFromFile(file);
      if (!text) setFileError("No QR code found in that photo. Try a sharper, closer photo of the label.");
      else found(text);
    } catch {
      setFileError("Couldn't read that image. Try a JPG or PNG photo.");
    } finally {
      setFileBusy(false);
    }
  }

  function onManual(e: FormEvent) {
    e.preventDefault();
    if (!manual.trim()) return;
    if (!found(manual)) setNotOurs(true);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="mx-auto flex max-w-md items-center justify-between px-5 py-4">
        <Link to="/">
          <Logo />
        </Link>
      </header>
      <main className="mx-auto max-w-md space-y-4 px-5 pb-16">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Scan a product</h1>
          <p className="mt-1 text-sm text-slate-600">Point your camera at the QR code on the pack. No app or sign-in needed.</p>
        </div>

        {cam.kind !== "error" && cam.kind !== "stopped" && (
          <div className="relative aspect-square overflow-hidden rounded-2xl bg-slate-900 shadow-sm">
            <video ref={videoRef} className="h-full w-full object-cover" playsInline muted aria-label="Camera preview" />
            {cam.kind === "starting" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-white">
                <Spinner /> Starting camera…
              </div>
            )}
            {cam.kind === "live" && (
              <>
                <div className="pointer-events-none absolute inset-[15%] rounded-2xl border-4 border-white/85 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                <div className="absolute inset-x-0 bottom-3 text-center text-xs font-medium text-white drop-shadow">Hold steady, scanning…</div>
              </>
            )}
            <div className="absolute top-3 right-3 flex gap-2">
              {hasMultipleCams && (
                <button
                  className="rounded-full bg-black/50 p-2 text-white"
                  onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
                  aria-label="Switch camera"
                >
                  <RefreshCw size={18} />
                </button>
              )}
              <button className="rounded-full bg-black/50 p-2 text-white" onClick={() => {
                  setEnabled(false);
                  setCam({ kind: "stopped" });
                }} aria-label="Turn camera off">
                <CameraOff size={18} />
              </button>
            </div>
          </div>
        )}

        {cam.kind === "error" && (
          <Card className="flex gap-3 text-sm text-slate-700">
            <CameraOff className="flex-none text-slate-400" size={20} />
            <div>
              <p>{cam.message}</p>
              <Button variant="secondary" className="mt-3" onClick={() => setAttempt((a) => a + 1)}>
                Try again
              </Button>
            </div>
          </Card>
        )}

        {cam.kind === "stopped" && (
          <Button className="w-full" onClick={() => setEnabled(true)}>
            <Camera size={16} /> Turn camera on
          </Button>
        )}

        {notOurs && (
          <Card className="flex gap-3 text-sm text-amber-800">
            <ShieldAlert className="flex-none" size={20} />
            That QR code isn't an OriginMark code. Look for the label that says "Scan to verify". If the pack only has a
            different code, it may not be protected by us.
          </Card>
        )}

        <Card>
          <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
            <ImageUp size={16} className="text-brand-700" /> Camera not working?
          </div>
          <p className="mt-1 text-sm text-slate-600">Take or upload a photo of the QR code.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className={cx("cursor-pointer", fileBusy && "pointer-events-none opacity-60")}>
              <input type="file" accept="image/*" capture="environment" onChange={onFile} disabled={fileBusy} className="sr-only" />
              <span className="flex items-center justify-center gap-2 rounded-lg bg-brand-700 px-3 py-2.5 text-sm font-medium text-white hover:bg-brand-800">
                <Camera size={16} /> Take photo
              </span>
            </label>
            <label className={cx("cursor-pointer", fileBusy && "pointer-events-none opacity-60")}>
              <input type="file" accept="image/*" onChange={onFile} disabled={fileBusy} className="sr-only" />
              <span className="flex items-center justify-center gap-2 rounded-lg bg-white px-3 py-2.5 text-sm font-medium text-slate-800 ring-1 ring-slate-300/80 hover:bg-slate-50">
                <ImageUp size={16} /> Upload photo
              </span>
            </label>
          </div>
          {fileBusy && <p className="mt-2 text-sm text-slate-500">Reading photo…</p>}
          {fileError && <p className="mt-2 text-sm text-red-700">{fileError}</p>}
        </Card>

        <Card>
          <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
            <Keyboard size={16} className="text-brand-700" /> Or type the code
          </div>
          <form onSubmit={onManual} className="mt-3 flex gap-2">
            <Input value={manual} onChange={(e) => { setManual(e.target.value); setNotOurs(false); }} placeholder="Paste the code or link" aria-label="Code" />
            <Button type="submit">Check</Button>
          </form>
        </Card>
      </main>
    </div>
  );
}
