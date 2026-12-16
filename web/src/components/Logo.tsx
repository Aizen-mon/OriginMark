import { ShieldCheck } from "lucide-react";
import { APP_NAME } from "@/config/app";

export function Logo({ small }: { small?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 font-semibold text-slate-900">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-700 text-white">
        <ShieldCheck size={16} />
      </span>
      {!small && <span>{APP_NAME}</span>}
    </span>
  );
}
