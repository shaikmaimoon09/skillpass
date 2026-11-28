import { pathToFileURL } from "node:url";

export function isMain(metaUrl: string) {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return metaUrl === pathToFileURL(entry).href;
  } catch {
    return entry.endsWith("identity.ts") || entry.includes("bin");
  }
}
