import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Route, Routes, NavLink } from "react-router-dom";
import LanguageSwitcher from "./components/LanguageSwitcher";
import BattleCanvas from "./components/BattleCanvas";
import ZoomWarning from "./components/ZoomWarning";
import "./App.css";

const TestHud = lazy(() => import("./playground/TestHud"));
const TestExpanse = lazy(() => import("./playground/TestExpanse"));
const TestWeapons = lazy(() => import("./playground/TestWeapons"));
const TestShip = lazy(() => import("./playground/TestShip"));
const ShipyardPage = lazy(() => import("./shipyard/ShipyardPage"));
const MapEditorPage = lazy(() => import("./map-editor/MapEditorPage"));
const ShipListPage = lazy(() => import("./components/ShipList"));

function App() {
  const { t } = useTranslation();
  const hideHeaderByQuery = new URLSearchParams(globalThis.location.search).get("hideHeader") === "1";
  const [showHeader, setShowHeader] = useState(() => !hideHeaderByQuery);

  const handleBattleActiveChange = useCallback(
    (active: boolean) => {
      if (active) {
        setShowHeader(false);
      } else if (!hideHeaderByQuery) {
        setShowHeader(true);
      }
    },
    [hideHeaderByQuery],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setShowHeader((prev) => !prev);
      }
    };
    globalThis.addEventListener("keydown", handleKeyDown);
    return () => globalThis.removeEventListener("keydown", handleKeyDown);
  }, []);

  const NAV_ITEMS = [
    // 根路径必须加 end
    { to: "/", label: t("title"), end: true },
    { to: "/hud", label: "HUD 测试中心" },
    { to: "/expanse", label: t("expanse.title") },
    { to: "/weapons", label: t("weapons.title") },
    { to: "/ship", label: t("ship.title") },
    { to: "/shipyard", label: t("shipyard.navTitle") },
    { to: "/map-editor", label: t("mapEditor.navTitle") },
    { to: "/ships", label: t("ships.title") },
  ];

  return (
    <div className="app">
      {showHeader && (
        <header className="app-header">
          <nav className="app-nav">
            {NAV_ITEMS.map(({ to, label, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? "active" : "")}>
                {label}
              </NavLink>
            ))}
            <div className="app-nav-end">
              <ZoomWarning variant="inline" />
              <LanguageSwitcher />
            </div>
          </nav>
        </header>
      )}
      {!showHeader && <ZoomWarning variant="floating" />}
      <main className="app-main">
        <Suspense fallback={<div className="app-loading">Loading...</div>}>
          <Routes>
            <Route
              path="/"
              element={
                <section className="map-section">
                  <BattleCanvas onBattleActiveChange={handleBattleActiveChange} />
                </section>
              }
            />
            <Route path="/hud" element={<TestHud />} />
            <Route path="/expanse" element={<TestExpanse />} />
            <Route path="/weapons" element={<TestWeapons />} />
            <Route path="/ship" element={<TestShip />} />
            <Route path="/shipyard" element={<ShipyardPage />} />
            <Route path="/map-editor" element={<MapEditorPage />} />
            <Route path="/ships" element={<ShipListPage />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export default App;
