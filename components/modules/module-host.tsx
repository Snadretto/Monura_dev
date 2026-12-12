"use client";

import dynamic from "next/dynamic";
import React from "react";

import { ModuleErrorBoundary } from "@/components/shell/module-error-boundary";
import type { PantrySection } from "@/components/modules/pantry/pantry-app";
import { isModuleRuntimeReady, type EffectiveModuleManifest, type ModuleId } from "@/lib/modules";
import type { ModuleApiClient } from "@/lib/client/api-client";
import type { UserProfile } from "@/lib/types";

const PantryApp = dynamic(
  () => import("@/components/modules/pantry/pantry-app").then((module) => module.PantryApp),
  { loading: () => <ModuleLoading label="Pantry" /> }
);

const PlanningApp = dynamic(
  () =>
    import("@/components/modules/planning/planning-app").then(
      (module) => module.PlanningApp
    ),
  { loading: () => <ModuleLoading label="Planning" /> }
);

const PantryPlanningExtension = dynamic(
  () =>
    import("@/components/modules/pantry/pantry-planning-extension").then(
      (module) => module.PantryPlanningExtension
    ),
  { loading: () => <ExtensionLoading /> }
);

const BudgetApp = dynamic(
  () =>
    import("@/components/modules/budget/budget-app").then((module) => module.BudgetApp),
  { loading: () => <ModuleLoading label="Budget" /> }
);

const RecipesApp = dynamic(
  () => import("@/components/modules/recipes/recipes-app").then(module => module.RecipesApp),
  { loading: () => <ModuleLoading label="Recipes" /> }
);

const RecipeStockExtension = dynamic(
  () => import("@/components/modules/pantry/planning-stock-extension").then(module => module.PlanningStockExtension),
  { loading: () => <ExtensionLoading /> }
);
const StockBookingPanel = dynamic(
  () => import("@/components/modules/pantry/stock-booking-panel").then(module => module.StockBookingPanel),
  { loading: () => <ExtensionLoading /> }
);
const RecipeProcurementExtension = dynamic(
  () => import("@/components/modules/pantry/planning-procurement-extension").then(module => module.PlanningProcurementExtension),
  { loading: () => <ExtensionLoading /> }
);
const RecipesPlanningExtension = dynamic(
  () => import("@/components/modules/planning/recipes-planning-extension").then(module => module.RecipesPlanningExtension),
  { loading: () => <ModuleLoading label="Meal shopping" /> }
);

const VehiclesApp = dynamic(
  () =>
    import("@/components/modules/vehicles/vehicles-app").then(
      (module) => module.VehiclesApp
    ),
  { loading: () => <ModuleLoading label="Vehicles" /> }
);

function ModuleLoading({ label }: { label: string }) {
  return (
    <section className="module-view" data-module-loading={label.toLowerCase()}>
      <article className="empty-state" aria-live="polite">
        <strong>Loading {label}...</strong>
        <p>The module workspace is being prepared.</p>
      </article>
    </section>
  );
}

function ExtensionLoading() {
  return (
    <article className="empty-state" aria-live="polite">
      <strong>Loading Pantry guidance...</strong>
      <p>Restock and expiry information is being prepared.</p>
    </article>
  );
}

type ModuleHostProps = {
  apiClient?: ModuleApiClient;
  activeModule: ModuleId;
  initialUser: UserProfile;
  manifest: EffectiveModuleManifest;
  pantrySection: PantrySection;
  pantryOpenItemRequest: number | null;
  onPantryOpenItemRequestHandled: (token: number) => void;
  onPantrySectionChange: (section: PantrySection) => void;
};

export function ModuleHost({
  apiClient,
  activeModule,
  initialUser,
  manifest,
  pantrySection,
  pantryOpenItemRequest,
  onPantryOpenItemRequestHandled,
  onPantrySectionChange
}: ModuleHostProps) {
  const moduleManifest = manifest.modules.find((module) => module.id === activeModule);
  if (!moduleManifest || !isModuleRuntimeReady(activeModule)) {
    return null;
  }

  let entry: React.ReactNode;

  switch (activeModule) {
    case "recipes": {
      const enabled = (id: string) => manifest.extensions.some(row => row.id === id);
      entry = <RecipesApp apiClient={apiClient}
        stockExtension={enabled("recipes-pantry") ? (from,onChanged) => <ModuleErrorBoundary moduleLabel="Ingredient stock" resetKey={`recipes-stock:${manifest.schemaVersion}`}>
          <RecipeStockExtension apiClient={apiClient} scheduledOn={from} onLinkChange={onChanged} />
          <StockBookingPanel apiClient={apiClient} kind="cooking" from={from} onChanged={onChanged} />
        </ModuleErrorBoundary> : undefined}
        planningExtension={enabled("recipes-planning") ? props => <ModuleErrorBoundary moduleLabel="Meal shopping" resetKey={`recipes-planning:${manifest.schemaVersion}`}>
          <RecipesPlanningExtension {...props} apiClient={apiClient}
            procurementExtension={enabled("recipes-procurement") ? preview => <ModuleErrorBoundary moduleLabel="Shopping preview" resetKey={`recipes-procurement:${manifest.schemaVersion}`}>
              <RecipeProcurementExtension {...preview} apiClient={apiClient} />
            </ModuleErrorBoundary> : undefined} />
        </ModuleErrorBoundary> : undefined} />;
      break;
    }
    case "pantry":
      entry = (
        <PantryApp
          apiClient={apiClient}
          openItemRequest={pantryOpenItemRequest}
          onOpenItemRequestHandled={onPantryOpenItemRequestHandled}
          section={pantrySection}
          onSectionChange={onPantrySectionChange}
        />
      );
      break;
    case "planning": {
      const extensionEnabled = manifest.extensions.some(
        (extension) => extension.id === "pantry-planning"
      );
      entry = (
        <PlanningApp
          apiClient={apiClient}
          extension={
            extensionEnabled ? (
              <ModuleErrorBoundary
                moduleLabel="Pantry guidance"
                resetKey={`pantry-planning:${manifest.schemaVersion}`}
              >
                <PantryPlanningExtension apiClient={apiClient} />
                <StockBookingPanel apiClient={apiClient} kind="purchase" />
              </ModuleErrorBoundary>
            ) : undefined
          }
        />
      );
      break;
    }
    case "budget":
      entry = <BudgetApp initialUser={initialUser} apiClient={apiClient} embedded />;
      break;
    case "vehicles":
      entry = <VehiclesApp apiClient={apiClient} />;
      break;
  }

  return (
    <ModuleErrorBoundary
      moduleLabel={moduleManifest.label}
      resetKey={`${activeModule}:${manifest.schemaVersion}`}
    >
      {entry}
    </ModuleErrorBoundary>
  );
}
