/** @param {{viewer:string,author:string,visibility:string|null|undefined,privateAccount:boolean|null|undefined,following:boolean,blocked:boolean,status?:string}} input */
export function canView({
  viewer,
  author,
  visibility,
  privateAccount,
  following,
  blocked,
  status = "active",
}) {
  if (status !== "active" || blocked) return false;
  if (viewer === author) return true;
  if (visibility === "only-me") return false;
  if (privateAccount || visibility === "followers") return following === true;
  return visibility === "public";
}
