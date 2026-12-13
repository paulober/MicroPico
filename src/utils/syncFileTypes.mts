import { readdirSync, statSync } from "fs";
import { basename, extname, join, relative, sep } from "path";

/**
 * Normalize the configured `micropico.syncFileTypes` entries.
 *
 * Entries are trimmed, duplicates are dropped, and both an empty entry
 * (`""`) and a lone dot (`"."`) become the empty string, which is the
 * sentinel for "files without an extension" (e.g. `main` in
 * `.git/refs/main`). All other entries are kept as written, with or
 * without a leading dot, which the upload library accepts either way.
 */
export function normalizeSyncFileTypes(fileTypes: string[]): string[] {
  const normalized = fileTypes.map(fileType => {
    const trimmed = fileType.trim();

    return trimmed === "." ? "" : trimmed;
  });

  return [...new Set(normalized)];
}

/**
 * Split normalized sync file types into the named types handed to the
 * upload library and the request to also sync extensionless files.
 *
 * The library turns every entry into a dotted extension (an empty entry
 * becomes `"."`, which `extname()` never returns for a file without an
 * extension), so extensionless files cannot be selected through it and
 * are uploaded separately by the caller.
 */
export function splitSyncFileTypes(fileTypes: string[]): {
  fileTypes: string[];
  includeExtensionless: boolean;
} {
  const normalized = normalizeSyncFileTypes(fileTypes);

  return {
    fileTypes: normalized.filter(fileType => fileType !== ""),
    includeExtensionless: normalized.includes(""),
  };
}

function stripSlashes(value: string): string {
  return value.replace(/^\/+/, "").replace(/\/+$/, "");
}

/**
 * Whether `relativePath` (posix style, relative to the sync folder) is
 * ignored by the resolved ignore items. Mirrors the matching the upload
 * library applies for project uploads: a wildcard item ignores a file
 * or folder with that name anywhere, any other item ignores that exact
 * path or everything below it as a folder.
 */
function isIgnoredSyncItem(
  relativePath: string,
  ignoredWildcardItems: string[],
  ignoredItems: string[],
): boolean {
  const fp = `/${relativePath}`;
  const bn = basename(relativePath);

  return (
    ignoredWildcardItems.some(item => {
      const target = stripSlashes(item.substring(3));

      return bn === target || fp.includes(`/${target}/`);
    }) ||
    ignoredItems.some(item => {
      const target = stripSlashes(item);

      return (
        target !== "" && (fp === `/${target}` || fp.startsWith(`/${target}/`))
      );
    })
  );
}

/**
 * Find every file below `folderPath` whose name has no extension,
 * skipping the items matched by `ignoredItems` (the resolved
 * `micropico.pyIgnore` list, see `resolveIgnoredSyncItems`).
 *
 * @returns Absolute file paths, sorted.
 */
export function findExtensionlessFiles(
  folderPath: string,
  ignoredItems: string[],
): string[] {
  const ignoredWildcardItems = ignoredItems.filter(item =>
    item.startsWith("**/"),
  );
  const ignoredDirectItems = ignoredItems.filter(
    item => !item.startsWith("**/"),
  );
  const result: string[] = [];

  function scanDir(dir: string): void {
    for (const entry of readdirSync(dir).sort()) {
      const fullPath = join(dir, entry);
      const relativePath = relative(folderPath, fullPath).split(sep).join("/");

      if (
        isIgnoredSyncItem(
          relativePath,
          ignoredWildcardItems,
          ignoredDirectItems,
        )
      ) {
        continue;
      }

      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        scanDir(fullPath);
      } else if (stat.isFile() && extname(entry) === "") {
        result.push(fullPath);
      }
    }
  }

  scanDir(folderPath);

  return result.sort();
}
