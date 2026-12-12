export interface EntrypointInventory {
  routes: Array<{ file: string; methods: string[]; aliasOf?: string }>;
  pages: string[];
  jobs: string[];
}
export function discoverEntrypoints(root: string): EntrypointInventory;
export function validateContract(root: string, contract: unknown, inventory?: EntrypointInventory): string[];
export function renderCoverage(contract: unknown): string;
