import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findExtensionlessFiles,
  normalizeSyncFileTypes,
  splitSyncFileTypes,
} from "./syncFileTypes.mjs";

describe("normalizeSyncFileTypes", () => {
  test("keeps named types as written", () => {
    assert.deepEqual(normalizeSyncFileTypes(["py", ".json"]), ["py", ".json"]);
  });

  test("an empty entry and a lone dot both mean no extension", () => {
    assert.deepEqual(normalizeSyncFileTypes(["py", "", "."]), ["py", ""]);
    assert.deepEqual(normalizeSyncFileTypes(["."]), [""]);
  });

  test("trims whitespace and drops duplicates", () => {
    assert.deepEqual(normalizeSyncFileTypes([" py ", "py", " txt"]), [
      "py",
      "txt",
    ]);
    assert.deepEqual(normalizeSyncFileTypes(["  "]), [""]);
  });
});

describe("splitSyncFileTypes", () => {
  test("separates the extensionless request from the named types", () => {
    assert.deepEqual(splitSyncFileTypes(["py", ""]), {
      fileTypes: ["py"],
      includeExtensionless: true,
    });
    assert.deepEqual(splitSyncFileTypes(["."]), {
      fileTypes: [],
      includeExtensionless: true,
    });
  });

  test("no extensionless request without an empty entry", () => {
    assert.deepEqual(splitSyncFileTypes(["py", "txt"]), {
      fileTypes: ["py", "txt"],
      includeExtensionless: false,
    });
    assert.deepEqual(splitSyncFileTypes([]), {
      fileTypes: [],
      includeExtensionless: false,
    });
  });
});

describe("findExtensionlessFiles", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "micropico-sync-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function file(path: string): string {
    const fullPath = join(dir, path);
    mkdirSync(join(fullPath, ".."), { recursive: true });
    writeFileSync(fullPath, "content");

    return fullPath;
  }

  test("finds files without an extension in subfolders", () => {
    file("main.py");
    const refsMain = file(".git/refs/main");
    const license = file("LICENSE");
    const dotEnv = file(".env");
    file("archive.tar.gz");
    file("trailingdot.");

    assert.deepEqual(
      findExtensionlessFiles(dir, []),
      [dotEnv, refsMain, license].sort(),
    );
  });

  test("respects wildcard and direct ignore items", () => {
    file(".git/refs/main");
    const kept = file("refs/heads");
    file("secret");
    file("build/output");

    const found = findExtensionlessFiles(dir, [
      "**/.git",
      "**/.DS_Store",
      "secret",
      "build",
    ]);

    assert.deepEqual(found, [kept]);
  });

  test("a wildcard item ignores that basename at any depth", () => {
    file("a/notes");
    const kept = file("b/keep");

    assert.deepEqual(findExtensionlessFiles(dir, ["**/notes"]), [kept]);
  });
});
