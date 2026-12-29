/** @param {unknown} values */
export function normalizeInterests(values) {
  if (
    !Array.isArray(values) ||
    values.length > 20 ||
    values.some((v) => typeof v !== "string")
  )
    return null;
  const tags = [
    ...new Set(values.map((v) => v.trim().replace(/^#/, "").toLowerCase())),
  ];
  return tags.length <= 10 && tags.every((v) => /^[a-z0-9_]{1,40}$/.test(v))
    ? tags
    : null;
}
/** @param {{owner:string,viewer:string,members:string[]}} input */
export function mayManageGroup({ owner, viewer, members }) {
  return owner === viewer && members.includes(viewer);
}
/** @param {{owner:string,viewer:string,members:string[],target:string}} input */
export function mayRemoveMember({ owner, viewer, members, target }) {
  return (
    mayManageGroup({ owner, viewer, members }) &&
    target !== viewer &&
    members.includes(target)
  );
}
/** @param {{owner:string,viewer:string,members:string[],target:string,eligible:boolean}} input */
export function mayTransferOwner({ owner, viewer, members, target, eligible }) {
  return (
    mayRemoveMember({ owner, viewer, members, target }) && eligible === true
  );
}
/** @param {{owner:string,viewer:string,members:string[]}} input */
export function mayLeaveGroup({ owner, viewer, members }) {
  return members.includes(viewer) && (owner !== viewer || members.length === 1);
}
