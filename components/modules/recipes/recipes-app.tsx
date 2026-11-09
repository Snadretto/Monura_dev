"use client";

import React, { useState } from "react";
import { RecipeBook } from "./recipe-book";
import { WeeklyPlanner, type RecipesExtensions } from "./weekly-planner";
import { WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { requestJson } from "@/lib/client/api-client";

/** Both visited panels stay mounted so closed drafts survive section changes. */
export function RecipesApp({ apiClient = requestJson, stockExtension, planningExtension }: { apiClient?: typeof requestJson } & RecipesExtensions) {
  const [view, setView] = useState<"book" | "week">("book");
  const [weekOpened, setWeekOpened] = useState(false);
  const [recipeRevision, setRecipeRevision] = useState(0);

  return <section className="module-view" data-module="recipes">
    <header className="module-header-card">
      <p className="eyebrow">Recipes module</p>
      <h1>Recipes</h1>
      <p>Your household recipes and weekly meals.</p>
    </header>
    <WorkspaceTabs id="recipes" label="Recipes sections"
      tabs={[{ id: "book", label: "Recipe book" }, { id: "week", label: "Week plan" }]}
      value={view} onChange={next => { setView(next); if (next === "week") setWeekOpened(true); }} />
    <div role="tabpanel" id="recipes-panel-book" aria-labelledby="recipes-tab-book" hidden={view !== "book"}>
      <RecipeBook apiClient={apiClient} onChanged={() => setRecipeRevision(value => value + 1)} />
    </div>
    <div role="tabpanel" id="recipes-panel-week" aria-labelledby="recipes-tab-week" hidden={view !== "week"}>
      {weekOpened ? <WeeklyPlanner apiClient={apiClient} recipeRevision={recipeRevision} stockExtension={stockExtension} planningExtension={planningExtension} /> : null}
    </div>
  </section>;
}
