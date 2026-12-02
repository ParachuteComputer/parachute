// A folder's name as a person types it (T-476: New vault's "a folder instead", Move, Share this folder): the path's
// first parts, plain words. Null when it is no folder a person's note can go in: empty, a dot part ("..", ".hidden"),
// or the app's own (Applets/, Parachute/).
export function cleanFolder(x: string): string | null {
  const parts = x.split("/").map((p) => p.replace(/[\u0000-\u001f\\:*?"<>|#[\]^]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!parts.length || parts.some((p) => p.startsWith("."))) return null;
  const f = parts.join("/");
  if (/^(applets|parachute)(\/|$)/i.test(f) || f.length > 200) return null;
  return f;
}
