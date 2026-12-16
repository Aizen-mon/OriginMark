import { cx } from "./ui";

/** The OriginMark seal: a shield with a check, on the brand colour. */
export function LogoMark({ className, invert }: { className?: string; invert?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className={cx("h-8 w-8", className)} aria-hidden="true">
      <rect width="32" height="32" rx="9" className={invert ? "fill-white/20" : "fill-brand-700"} />
      <path d="M16 6.5l8 3v6.2c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V9.5z" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M12.3 16.2l2.6 2.6 4.9-5.2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ small, invert }: { small?: boolean; invert?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark className={small ? "h-7 w-7" : undefined} invert={invert} />
      {!small && (
        <span className={cx("text-[17px] font-semibold tracking-tight", invert ? "text-white" : "text-ink")}>
          Origin<span className={invert ? "text-white/75" : "text-brand-700"}>Mark</span>
        </span>
      )}
    </span>
  );
}
