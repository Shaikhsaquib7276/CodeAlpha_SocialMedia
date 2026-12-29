/** @param {string} text @param {string|null|undefined} imageId */
export function hasMessage(text, imageId) {
  return (
    typeof text === "string" &&
    (text.trim().length > 0 ||
      (typeof imageId === "string" && imageId.length > 0))
  );
}
/** @param {{text?:string|null,imageId?:unknown,deletedAt?:unknown}} existing @param {{text:string,imageId?:unknown}} incoming */
export function samePayload(existing, incoming) {
  return (
    !existing.deletedAt &&
    existing.text === incoming.text &&
    String(existing.imageId ?? "") === String(incoming.imageId ?? "")
  );
}
/** @param {{viewer:string,sender:string,available:boolean,deleted:boolean}} input */
export function mayChangeMessage({ viewer, sender, available, deleted }) {
  return available === true && !deleted && viewer === sender;
}
/** @param {string} messageId @param {string|null|undefined} lastReadId */
export function isRead(messageId, lastReadId) {
  return (
    typeof lastReadId === "string" &&
    lastReadId.length === 24 &&
    typeof messageId === "string" &&
    messageId.length === 24 &&
    lastReadId >= messageId
  );
}
/** @param {number} expiresAt @param {number} typingUntil @param {number} now */
export function activityFlags(expiresAt, typingUntil, now) {
  const active = Number.isFinite(expiresAt) && expiresAt > now;
  return {
    active,
    typing: active && Number.isFinite(typingUntil) && typingUntil > now,
  };
}
