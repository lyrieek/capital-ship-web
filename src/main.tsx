import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
import "./styles.css";
import "./i18n";
import { hydrateCustomBlueprints } from "./shipyard/blueprint-store";
import { hydrateCustomMaps } from "./map-editor/map-store";

hydrateCustomBlueprints();
hydrateCustomMaps();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>,
);
