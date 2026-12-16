import { useState, type FormEvent } from "react";
import { CheckCircle2, ImagePlus, Store, X } from "lucide-react";
import { Button, Card, Input, cx } from "@/components/ui";
import { publicPost } from "@/lib/http";
import { getDeviceId } from "@/lib/device";

export const MARKETPLACES: { id: string; label: string }[] = [
  { id: "amazon", label: "Amazon" },
  { id: "flipkart", label: "Flipkart" },
  { id: "meesho", label: "Meesho" },
  { id: "nykaa", label: "Nykaa" },
  { id: "healthkart", label: "HealthKart" },
  { id: "jiomart", label: "JioMart" },
  { id: "tata_cliq", label: "Tata CLiQ" },
  { id: "myntra", label: "Myntra" },
  { id: "brand_website", label: "Brand website" },
  { id: "instagram_whatsapp", label: "Instagram / WhatsApp" },
  { id: "gym_or_local_store", label: "Gym or local store" },
  { id: "pharmacy", label: "Pharmacy" },
  { id: "other", label: "Somewhere else" },
];
const ONLINE = new Set(["amazon", "flipkart", "meesho", "nykaa", "healthkart", "jiomart", "tata_cliq", "myntra", "instagram_whatsapp", "other"]);
const LOCAL = new Set(["gym_or_local_store", "pharmacy"]);
const MAX_BYTES = 380 * 1024;

/** Shrinks a photo in the browser (max 1280px, JPEG) so receipts stay small and EXIF data is dropped. */
export async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const q of [0.75, 0.6, 0.45, 0.3]) {
    const url = canvas.toDataURL("image/jpeg", q);
    if ((url.length - url.indexOf(",") - 1) * 0.75 <= MAX_BYTES) return url;
  }
  throw new Error("That photo is too large. Try a closer crop of the receipt.");
}

/**
 * "Where did you buy this?" on the scan page. Shoppers whose scan raised a
 * warning see it straight away; others see a short optional version.
 */
export function PurchaseReportCard({ code, urgent, brandName }: { code: string; urgent: boolean; brandName?: string }) {
  const [open, setOpen] = useState(urgent);
  const [marketplace, setMarketplace] = useState<string | null>(null);
  const [sellerName, setSellerName] = useState("");
  const [listingUrl, setListingUrl] = useState("");
  const [storeCity, setStoreCity] = useState("");
  const [price, setPrice] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      setReceipt(await compressImage(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!marketplace) return;
    setBusy(true);
    setError(null);
    try {
      const link = listingUrl.trim();
      await publicPost("/reports", {
        code,
        deviceId: getDeviceId(),
        marketplace,
        ...(sellerName.trim() ? { sellerName: sellerName.trim() } : {}),
        ...(link ? { listingUrl: /^https?:\/\//i.test(link) ? link : `https://${link}` } : {}),
        ...(storeCity.trim() ? { storeCity: storeCity.trim() } : {}),
        ...(price.trim() && Number(price) >= 0 ? { price: Number(price) } : {}),
        ...(receipt ? { receipt } : {}),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send that");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Card>
        <div className="flex items-start gap-3">
          <CheckCircle2 size={20} className="mt-0.5 flex-none text-emerald-600" />
          <div>
            <h3 className="font-medium text-slate-900">Thanks, that helps</h3>
            <p className="mt-0.5 text-sm text-slate-600">
              {urgent
                ? `${brandName ?? "The brand"} will use this to find and stop the seller.`
                : "This helps the brand keep track of where real packs are sold."}
            </p>
          </div>
        </div>
      </Card>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-xs hover:border-slate-300"
      >
        <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-slate-100 text-slate-600">
          <Store size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-slate-900">Where did you buy this?</span>
          <span className="block text-xs text-slate-500">Optional, takes 20 seconds. Helps fight fakes.</span>
        </span>
      </button>
    );
  }

  return (
    <Card className={urgent ? "ring-1 ring-amber-300" : undefined}>
      <h3 className="font-medium text-slate-900">{urgent ? "Tell us where you bought it" : "Where did you buy this?"}</h3>
      <p className="mt-0.5 text-sm text-slate-600">
        {urgent
          ? "Copies usually come from a few sellers. Your answer helps the brand find them and get you a real pack."
          : "This helps the brand spot sellers of fakes. Nothing here is shown publicly."}
      </p>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Where you bought it">
          {MARKETPLACES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={marketplace === m.id}
              onClick={() => setMarketplace(m.id)}
              className={cx(
                "rounded-full px-3 py-1.5 text-sm ring-1 ring-inset",
                marketplace === m.id ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200 hover:ring-slate-300",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        {marketplace && (
          <>
            <label className="block">
              <span className="text-xs font-medium text-slate-600">{LOCAL.has(marketplace) ? "Store name" : "Seller name"}</span>
              <Input
                className="mt-1"
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
                maxLength={120}
                placeholder={LOCAL.has(marketplace) ? "e.g. Iron Paradise Gym" : "As shown under “Sold by”"}
              />
            </label>
            {ONLINE.has(marketplace) && (
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Link to the listing or seller (optional)</span>
                <Input
                  className="mt-1"
                  value={listingUrl}
                  onChange={(e) => setListingUrl(e.target.value)}
                  maxLength={500}
                  inputMode="url"
                  placeholder="Paste from the app's Share button"
                />
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              {LOCAL.has(marketplace) && (
                <label className="block">
                  <span className="text-xs font-medium text-slate-600">City</span>
                  <Input className="mt-1" value={storeCity} onChange={(e) => setStoreCity(e.target.value)} maxLength={80} />
                </label>
              )}
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Price paid (₹, optional)</span>
                <Input className="mt-1" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" />
              </label>
            </div>
            <div>
              {receipt ? (
                <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-2">
                  <img src={receipt} alt="Receipt" className="h-14 w-14 rounded-lg object-cover" />
                  <span className="flex-1 text-sm text-slate-700">Receipt added</span>
                  <button type="button" onClick={() => setReceipt(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-200" aria-label="Remove receipt">
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 py-3 text-sm text-slate-600 hover:border-slate-400">
                  <ImagePlus size={18} /> Add a photo of the bill or order page (optional)
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => pickPhoto(e.target.files?.[0])} />
                </label>
              )}
            </div>
          </>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" disabled={!marketplace || busy}>
            {busy ? "Sending…" : "Send"}
          </Button>
          {!urgent && (
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Not now
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
