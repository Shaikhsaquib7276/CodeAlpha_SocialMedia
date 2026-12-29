import { canView } from "./policy.mjs";
/** @param {Parameters<typeof canView>[0] & {expiresAt:string|Date,highlight:boolean,now?:number}} input */
export function canViewStory(input) {
  return (
    (input.highlight ||
      new Date(input.expiresAt).getTime() > (input.now ?? Date.now())) &&
    canView(input)
  );
}
/** @param {{viewer:string,members:string[],active:string[],blockedPairs:string[][]}} input */
export function canUseGroup({ viewer, members, active, blockedPairs }) {
  return (
    members.includes(viewer) &&
    members.length >= 2 &&
    members.every((id) => active.includes(id)) &&
    !blockedPairs.some(([a, b]) => members.includes(a) && members.includes(b))
  );
}
