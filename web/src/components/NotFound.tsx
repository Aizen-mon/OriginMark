import { Link } from "react-router";
import { Compass } from "lucide-react";
import { Button } from "./ui";
import { Logo } from "./Logo";

/** Shown for links that don't match any page. */
export function NotFound({ backTo = "/", backLabel = "Go to the home page", inline = false }: { backTo?: string; backLabel?: string; inline?: boolean }) {
  const body = (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
        <Compass size={24} />
      </div>
      <h1 className="text-lg font-semibold text-slate-900">Page not found</h1>
      <p className="max-w-sm text-sm text-slate-600">
        {inline
          ? "This page doesn't exist in your workspace. It may have moved, or the link has a typo."
          : "This link doesn't go anywhere. If you were scanning a product, use the camera scanner or type the code from the label."}
      </p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Link to={backTo}>
          <Button variant="secondary">{backLabel}</Button>
        </Link>
        {!inline && (
          <Link to="/scan">
            <Button>Scan a code</Button>
          </Link>
        )}
      </div>
    </div>
  );
  if (inline) return <div className="py-16">{body}</div>;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-slate-50 p-6">
      <Logo />
      {body}
    </div>
  );
}
