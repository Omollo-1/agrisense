import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@agrisense/ui-web/styles.css";
import "./auth.css";
import { API_URL, createServices } from "./api";
import { App } from "./App";

const services = createServices({ baseUrl: API_URL });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App services={services} />
    </BrowserRouter>
  </StrictMode>,
);
