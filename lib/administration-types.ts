import type { ModuleId } from "@/lib/modules";

export type AdminModule = { id: ModuleId; label: string; globallyEnabled: boolean; runtimeReady?: boolean };
export type AdminHouseholdSummary = { id: string; name: string; active: boolean };
export type AdminMember = { identityId: string; subject: string; issuer: string; identityActive: boolean; self: boolean };
export type AdminHousehold = AdminHouseholdSummary & {
  moduleIds: string[];
  members: AdminMember[];
  revision: string;
};
export type AdminHouseholdList = { households: AdminHouseholdSummary[]; modules: AdminModule[]; next: number | null; directoryConfigured: boolean; userCreationConfigured?: boolean };
export type DirectoryUser = { subject: string; username: string; displayName: string; email: string; enabled: boolean };
export type DirectorySearch = { users: DirectoryUser[]; next: number | null };
