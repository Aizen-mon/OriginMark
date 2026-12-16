import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./index.css";
import Landing from "./pages/Landing";
import ScanPage from "./pages/ScanPage";
import { Spinner } from "./components/ui";

// The brand console (Clerk, charts, map) is split out so the public scan page stays light.
const BrandConsole = lazy(() => import("./pages/console/BrandConsole"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/s/:code" element={<ScanPage />} />
        <Route
          path="/app/*"
          element={
            <Suspense
              fallback={
                <div className="flex min-h-screen items-center justify-center">
                  <Spinner />
                </div>
              }
            >
              <BrandConsole />
            </Suspense>
          }
        />
        <Route path="*" element={<Landing />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
