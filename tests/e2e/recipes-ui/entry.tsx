import React from "react";
import { createRoot } from "react-dom/client";
import { HouseholdWorkspace } from "../../../components/household-workspace";
import { ThemeProvider } from "../../../components/theme-provider";
import { session } from "./fixtures";

createRoot(document.getElementById("root")!).render(<ThemeProvider><HouseholdWorkspace initialSession={session} /></ThemeProvider>);
