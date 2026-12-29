export function extractTags(text) {
  return [
    ...new Set(
      [
        ...text.matchAll(
          /(?:^|[^\p{L}\p{N}_])#([a-zA-Z0-9_]{1,40})(?![a-zA-Z0-9_])/gu,
        ),
      ].map((m) => m[1].toLowerCase()),
    ),
  ].slice(0, 20);
}
export function directKey(a, b) {
  if (a === b) throw new Error("Cannot message yourself");
  return [a, b].sort().join(":");
}
export function mayMessage({ member, active, blocked }) {
  return member && active && !blocked;
}

export function extractMentions(text) {
  return [
    ...new Set(
      [
        ...text.matchAll(
          /(?:^|[^\p{L}\p{N}_@])@([a-zA-Z0-9_]{3,24})(?![a-zA-Z0-9_])/gu,
        ),
      ].map((m) => m[1].toLowerCase()),
    ),
  ].slice(0, 10);
}
