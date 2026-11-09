import { PLANNING_MIGRATIONS } from "./migrations";
import { PLANNING_RECIPES_HANDOVER_MIGRATION } from "./recipes-handover-migration";

// The published v1–v6 registry remains a frozen historical contract.
export const PLANNING_RUNTIME_MIGRATIONS = [...PLANNING_MIGRATIONS, PLANNING_RECIPES_HANDOVER_MIGRATION] as const;
