/**
 * FNV-1a over a short string. Used wherever a date, an arena id or a mission
 * pair has to pick art or a course without a table: small, stable and identical
 * in every browser.
 */
export function hashSeed(text) {
  let hash = 0x811c9dc5;
  const source = String(text ?? '');
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
