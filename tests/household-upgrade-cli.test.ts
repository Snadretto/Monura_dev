import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseHouseholdUpgradeCommand } from "@/scripts/household-upgrade";
import { normalizeHouseholdUpgradeRequest } from "@/lib/server/core/operator-household-upgrade";
import { KEYCLOAK_REALM, KEYCLOAK_URL } from "@/lib/server/config";

describe("explicit operator household upgrade input",()=>{
  const request={householdId:randomUUID(),householdName:"Synthetic A",issuer:`${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`,
    adminSubject:"synthetic-admin",memberSubjects:["synthetic-z","synthetic-a"],reason:"Reviewed synthetic upgrade"};
  it("requires a reviewed exact hash for apply and accepts no extra flags",()=>{
    expect(parseHouseholdUpgradeCommand(["plan"])).toEqual({action:"plan",hash:undefined});
    expect(parseHouseholdUpgradeCommand(["apply","a".repeat(64)])).toEqual({action:"apply",hash:"a".repeat(64)});
    for(const args of [[],["apply"],["plan","a".repeat(64)],["apply","short"],["apply","a".repeat(64),"extra"],["bootstrap"]])
      expect(()=>parseHouseholdUpgradeCommand(args)).toThrow("Usage");
  });
  it("keeps admin membership explicit and rejects realm/name-based or ambiguous input",()=>{
    expect(normalizeHouseholdUpgradeRequest(request).memberSubjects).toEqual(["synthetic-a","synthetic-z"]);
    expect(normalizeHouseholdUpgradeRequest({...request,memberSubjects:[]}).memberSubjects).toEqual([]);
    for(const invalid of [{...request,householdId:"last-user"},{...request,issuer:"https://wrong.example/realms/monura"},
      {...request,memberSubjects:["duplicate","duplicate"]},{...request,memberSubjects:["display name"]},
      {...request,allRealmUsers:true},{...request,adminSubject:""},{...request,reason:""}])
      expect(()=>normalizeHouseholdUpgradeRequest(invalid)).toThrow();
  });
});
