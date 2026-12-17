import { ClerkProvider, SignIn, useAuth } from "@clerk/react";
import { lazy, Suspense, type ReactNode } from "react";
import { Route, Routes } from "react-router";
import { Card, Spinner } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { CLERK_PUBLISHABLE_KEY } from "@/config/app";
import Workspaces from "./Workspaces";
import BrandLayout from "./BrandLayout";
import Dashboard from "./Dashboard";
import Products from "./Products";
import Batches from "./Batches";
import Alerts from "./Alerts";
import Customers from "./Customers";
import FollowUps from "./FollowUps";
import Sellers from "./Sellers";
import Settings from "./Settings";
// The assistant pulls in a Markdown renderer, so it loads only when opened.
const Insights = lazy(() => import("./Insights"));
import InviteAccept from "./InviteAccept";
import { NotFound } from "@/components/NotFound";

function RequireSignIn({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (!isSignedIn) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
        <Logo />
        <SignIn routing="hash" />
      </div>
    );
  }
  return <>{children}</>;
}

export default function BrandConsole() {
  if (!CLERK_PUBLISHABLE_KEY) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <Card className="max-w-md text-sm text-slate-600">
          Set <code>VITE_CLERK_PUBLISHABLE_KEY</code> in <code>web/.env.local</code> to enable brand sign-in.
        </Card>
      </div>
    );
  }
  return (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} afterSignOutUrl="/">
      <RequireSignIn>
        <Routes>
          <Route index element={<Workspaces />} />
          <Route path="invite/:token" element={<InviteAccept />} />
          <Route path=":brandId" element={<BrandLayout />}>
            <Route index element={<Dashboard />} />
            <Route
              path="insights"
              element={
                <Suspense fallback={<Spinner />}>
                  <Insights />
                </Suspense>
              }
            />
            <Route path="products" element={<Products />} />
            <Route path="batches" element={<Batches />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="customers" element={<Customers />} />
            <Route path="followups" element={<FollowUps />} />
            <Route path="sellers" element={<Sellers />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<NotFound inline backTo="." backLabel="Back to the dashboard" />} />
          </Route>
          <Route path="*" element={<NotFound backTo="/app" backLabel="Go to your workspaces" />} />
        </Routes>
      </RequireSignIn>
    </ClerkProvider>
  );
}
