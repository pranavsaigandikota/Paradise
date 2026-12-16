import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/paradise.css";

const HandsPage = lazy(() => import("./pages/HandsPage.jsx"));
const EyesPage = lazy(() => import("./pages/EyesPage.jsx"));
const BeaconPage = lazy(() => import("./pages/BeaconPage.jsx"));
const LegendPage = lazy(() => import("./pages/LegendPage.jsx"));

function App() {
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, "").replace(/\.html$/, "");
  let Page = HandsPage;
  if (path === "/eyes") Page = EyesPage;
  else if (path === "/beacon") Page = BeaconPage;
  else if (path === "/legend") Page = LegendPage;

  return (
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  );
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
