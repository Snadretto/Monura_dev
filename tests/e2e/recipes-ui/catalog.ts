// Build alias used exclusively by run-recipes-ui-e2e.mjs, never by Next/runtime.
import * as actual from "../../../lib/modules";
import { recipesTestCatalog } from "../../helpers/recipes-test-catalog";
export * from "../../../lib/modules";
export const { isModuleRuntimeReady, resolveEffectiveModuleManifest } = recipesTestCatalog(actual);
