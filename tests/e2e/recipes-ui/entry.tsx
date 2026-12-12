import React from "react";
import { createRoot } from "react-dom/client";
import { HouseholdWorkspace } from "../../../components/household-workspace";
import { ThemeProvider } from "../../../components/theme-provider";
import { session } from "./fixtures";
import { StockBookingPanel } from "../../../components/modules/pantry/stock-booking-panel";
import { createHouseholdApiClient } from "../../../lib/client/api-client";

const bookingKind = new URLSearchParams(location.search).get("stock");
createRoot(document.getElementById("root")!).render(<ThemeProvider>{bookingKind
  ? <StockBookingPanel apiClient={createHouseholdApiClient({ contextRevision: session.contextRevision!, csrfToken: session.csrfToken! })} kind={bookingKind === "purchase" ? "purchase" : bookingKind === "cooking" ? "cooking" : undefined} from="2026-12-07" />
  : <HouseholdWorkspace initialSession={session} />}</ThemeProvider>);
