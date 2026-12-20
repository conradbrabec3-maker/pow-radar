import React from "react";
import ReactDOM from "react-dom/client";

// Fonts are bundled from npm (@fontsource), never loaded from the internet at runtime (§8.2).
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "./map/maplibreSetup";
import { installRadarProtocol } from "./radar/protocol";
import { installGridProtocol } from "./grid/protocol";
import "./styles/tokens.css";
import "./styles/app.css";

import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initSettings } from "./settings/settings";
import { initFavourites } from "./resorts/favourites";

installRadarProtocol();
installGridProtocol();

// Settings and favourites come from the app data folder before the first render, so the app opens
// on the right resort, view and units.
void Promise.all([initSettings(), initFavourites()]).finally(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
