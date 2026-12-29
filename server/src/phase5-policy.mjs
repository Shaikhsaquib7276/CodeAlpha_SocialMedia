/** @param {string} role @param {string} action @param {string} targetType */
export function roleAllows(role, action, targetType) {
  if (role !== "moderator" && role !== "admin") return false;
  return (
    action === "dismiss" ||
    (action === "remove-post" && targetType === "post") ||
    (role === "admin" && action === "suspend-user" && targetType === "user")
  );
}
/** @param {{visibility?:string|null,status?:string|null}|null|undefined} post @param {{privateAccount?:boolean|null,status?:string|null}|null|undefined} author */
export function publicReview(post, author) {
  return Boolean(
    post &&
    author &&
    post.visibility === "public" &&
    author.privateAccount === false &&
    post.status === "active" &&
    author.status === "active",
  );
}
/** @param {{viewer:string,owner:string,privateAccount?:boolean|null,following:boolean,blocked:boolean,active:boolean}} input */
export function profileMediaAllowed({
  viewer,
  owner,
  privateAccount,
  following,
  blocked,
  active,
}) {
  return (
    active === true &&
    !blocked &&
    (viewer === owner || privateAccount === false || following === true)
  );
}
/** @param {{id:string,role?:string|null}|null} actor @param {{id:string,role?:string|null,status?:string|null}|null} target */
export function suspensionAllowed(actor, target) {
  return Boolean(
    actor &&
    target &&
    actor.id !== target.id &&
    actor.role === "admin" &&
    target.role === "user" &&
    target.status === "active",
  );
}
