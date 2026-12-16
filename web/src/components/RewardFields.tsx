import { Field, Input } from "@/components/ui";
import type { Reward } from "@/lib/types";

/** Editor for the perks a shopper gets when they claim a unit. */
export function RewardFields({ value, onChange, disabled }: { value: Reward; onChange: (r: Reward) => void; disabled?: boolean }) {
  const set = (patch: Partial<Reward>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Warranty (months)" hint="0 = no warranty. Activated when the buyer registers their phone.">
        <Input type="number" min={0} max={120} value={value.warrantyMonths} disabled={disabled} onChange={(e) => set({ warrantyMonths: Number(e.target.value) || 0 })} />
      </Field>
      <Field label="Loyalty points per claim" hint="0 = no points. Points add up per phone number.">
        <Input type="number" min={0} max={100000} value={value.loyaltyPoints} disabled={disabled} onChange={(e) => set({ loyaltyPoints: Number(e.target.value) || 0 })} />
      </Field>
      <Field label="Lab report / certificate link" hint="Shown only to the buyer who claims the pack. Must start with https://">
        <Input type="url" value={value.certificateUrl} disabled={disabled} maxLength={500} placeholder="https://…" onChange={(e) => set({ certificateUrl: e.target.value })} />
      </Field>
      <Field label="Link label">
        <Input value={value.certificateLabel} disabled={disabled} maxLength={80} placeholder="Lab report" onChange={(e) => set({ certificateLabel: e.target.value })} />
      </Field>
    </div>
  );
}

export function rewardSummary(r: Reward | null | undefined): string {
  if (!r) return "—";
  const parts = [];
  if (r.warrantyMonths) parts.push(`${r.warrantyMonths}-mo warranty`);
  if (r.loyaltyPoints) parts.push(`${r.loyaltyPoints} pts`);
  if (r.certificateUrl) parts.push(r.certificateLabel || "Lab report");
  return parts.join(" · ") || "None";
}
