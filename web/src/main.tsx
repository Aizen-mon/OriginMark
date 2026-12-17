import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";
import Landing from "./pages/Landing";
import ScanPage from "./pages/ScanPage";
import StopPage from "./pages/StopPage";
import { Spinner } from "./components/ui";
import { NotFound } from "./components/NotFound";

// The brand console (Clerk, charts, map) is split out so the public scan page stays light.
const BrandConsole = lazy(() => import("./pages/console/BrandConsole"));
const Scanner = lazy(() => import("./pages/Scanner"));

const loading = (
  <div className="flex min-h-screen items-center justify-center">
    <Spinner />
  </div>
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route
          path="/scan"
          element={
            <Suspense fallback={loading}>
              <Scanner />
            </Suspense>
          }
        />
        <Route path="/s/:code" element={<ScanPage />} />
        <Route path="/stop/:token" element={<StopPage />} />
        <Route
          path="/app/*"
          element={
            <Suspense fallback={loading}>
              <BrandConsole />
            </Suspense>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
