export const RING_MS = 45_000;
export const LEASE_MS = 45_000;
export const HISTORY_MS = 30 * 86400_000;
/** @param {any} call @param {number} now */
export function expired(call, now) {
  if (call.status === "ringing") return Number(call.ringUntil) <= now;
  if (call.status === "accepted")
    return Number(call.callerUntil) <= now || Number(call.calleeUntil) <= now;
  return false;
}
/** @param {any} call @param {string} viewer */
export function side(call, viewer) {
  return String(call.callerId) === viewer
    ? "caller"
    : String(call.calleeId) === viewer
      ? "callee"
      : null;
}
/** @param {any} call @param {string} viewer @param {string} key */
export function ownsDevice(call, viewer, key) {
  const s = side(call, viewer);
  return (
    !!s && typeof key === "string" && key.length > 0 && call[s + "Key"] === key
  );
}
/** @param {any} call @param {string} viewer @param {string} action @param {number} now */
export function canTransition(call, viewer, action, now) {
  const s = side(call, viewer);
  if (!s || expired(call, now)) return false;
  if (call.status === "ringing")
    return (
      (s === "callee" && (action === "accept" || action === "decline")) ||
      (s === "caller" && action === "end")
    );
  return call.status === "accepted" && action === "end";
}
/** @param {any} call @param {string} viewer @param {string} type @param {number} now */
export function canSignal(call, viewer, type, now) {
  const s = side(call, viewer);
  return (
    call.status === "accepted" &&
    !expired(call, now) &&
    ((s === "caller" && type === "offer" && !call.offer) ||
      (s === "callee" && type === "answer" && !!call.offer && !call.answer))
  );
}
