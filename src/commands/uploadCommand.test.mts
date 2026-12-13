import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __lastProgressTask } from "../test-support/vscodeStub.mjs";
import { OperationResultType } from "../test-support/picoMpyComStub.mjs";
import { SessionContext } from "./sessionContext.mjs";
import { UploadCommand } from "./uploadCommand.mjs";

type ProgressCb = (total: number, current: number, path: string) => void;

interface Setup {
  calls: {
    project: Array<{ folder: string; fileTypes: string[] }>;
    files: Array<{ files: string[]; target: string; baseDir?: string }>;
    started: number;
    stopped: number;
  };
  command: UploadCommand;
}

function setup(
  dir: string,
  syncFileTypes: string[],
  ignored: string[] = [],
): Setup {
  const calls: Setup["calls"] = {
    project: [],
    files: [],
    started: 0,
    stopped: 0,
  };
  const com = {
    isPortDisconnected: () => false,
    interruptExecution: () => {},
    uploadProject: (
      folder: string,
      fileTypes: string[],
      _ignored: string[],
      progress?: ProgressCb,
    ) => {
      calls.project.push({ folder, fileTypes });
      progress?.(1, 1, "main.py");

      return Promise.resolve({
        type: OperationResultType.commandResult,
        result: true,
      });
    },
    uploadFiles: (
      files: string[],
      target: string,
      baseDir?: string,
      progress?: ProgressCb,
    ) => {
      calls.files.push({ files, target, baseDir });
      progress?.(1, 1, "main");

      return Promise.resolve({
        type: OperationResultType.commandResult,
        result: true,
      });
    },
    runCommand: () => Promise.resolve(undefined),
  };
  const settings = {
    reload: () => {},
    requestSyncFolder: () => Promise.resolve(["", dir]),
    getIngoredSyncItems: () => ignored,
    getSyncFileTypes: () => syncFileTypes,
    getBoolean: () => false,
  };

  const ctx = new SessionContext(settings as never, com as never);
  ctx.ui = {
    userOperationStarted: () => calls.started++,
    userOperationStopped: () => calls.stopped++,
  } as never;

  return { calls, command: new UploadCommand(ctx) };
}

describe("UploadCommand syncFileTypes", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "micropico-upload-"));
    writeFileSync(join(dir, "main.py"), "print('hi')");
    writeFileSync(join(dir, "LICENSE"), "text");
    mkdirSync(join(dir, ".git", "refs"), { recursive: true });
    writeFileSync(join(dir, ".git", "refs", "main"), "abc123");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("an empty entry uploads extensionless files in a second phase", async () => {
    const { calls, command } = setup(dir, ["py", ""]);

    await command.execute();
    await __lastProgressTask();

    assert.deepEqual(calls.project, [{ folder: dir, fileTypes: ["py"] }]);
    assert.deepEqual(calls.files, [
      {
        files: [join(dir, ".git", "refs", "main"), join(dir, "LICENSE")],
        target: "/",
        baseDir: dir,
      },
    ]);
    assert.equal(calls.started, 1);
    assert.equal(calls.stopped, 1);
  });

  test("without an empty entry nothing is uploaded separately", async () => {
    const { calls, command } = setup(dir, ["py"]);

    await command.execute();
    await __lastProgressTask();

    assert.deepEqual(calls.project, [{ folder: dir, fileTypes: ["py"] }]);
    assert.deepEqual(calls.files, []);
  });

  test("only an empty entry skips the project upload", async () => {
    const { calls, command } = setup(dir, [""]);

    await command.execute();
    await __lastProgressTask();

    assert.deepEqual(calls.project, []);
    assert.deepEqual(calls.files, [
      {
        files: [join(dir, ".git", "refs", "main"), join(dir, "LICENSE")],
        target: "/",
        baseDir: dir,
      },
    ]);
  });

  test("an empty list still means sync all file types", async () => {
    const { calls, command } = setup(dir, []);

    await command.execute();
    await __lastProgressTask();

    assert.deepEqual(calls.project, [{ folder: dir, fileTypes: [] }]);
    assert.deepEqual(calls.files, []);
  });

  test("ignored extensionless files are not uploaded", async () => {
    const { calls, command } = setup(dir, ["py", ""], ["**/.git"]);

    await command.execute();
    await __lastProgressTask();

    assert.deepEqual(calls.files, [
      { files: [join(dir, "LICENSE")], target: "/", baseDir: dir },
    ]);
  });
});
