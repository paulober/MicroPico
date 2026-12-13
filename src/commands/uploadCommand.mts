import * as vscode from "vscode";
import { l10n } from "vscode";
import { OperationResultType } from "@paulober/pico-mpy-com";
import { commandPrefix } from "../api.mjs";
import { SettingsKey } from "../settings.mjs";
import { resolveIgnoredSyncItems } from "../utils/syncIgnore.mjs";
import {
  findExtensionlessFiles,
  splitSyncFileTypes,
} from "../utils/syncFileTypes.mjs";
import Logger from "../logger.mjs";
import { Command } from "./command.mjs";

/** Uploads the project's sync folder to the board. */
export class UploadCommand extends Command {
  public readonly id = "upload";

  private readonly logger = new Logger("UploadCommand");

  public async execute(): Promise<void> {
    if (this.ctx.com.isPortDisconnected()) {
      void vscode.window.showWarningMessage(
        l10n.t("Please connect to the board first."),
      );

      return;
    }

    this.ctx.settings.reload();

    const syncDir = await this.ctx.settings.requestSyncFolder("Upload");
    if (syncDir === undefined) {
      void vscode.window.showWarningMessage(
        l10n.t("Upload canceled. No sync folder selected."),
      );

      return;
    }

    if (await this.ctx.checkForRunningOperation("Upload")) {
      return;
    }

    const ignoredSyncItems = resolveIgnoredSyncItems(
      this.ctx.settings.getIngoredSyncItems(),
      syncDir[0],
    );

    if (this.ctx.settings.getBoolean(SettingsKey.gcBeforeUpload)) {
      // TODO: maybe do soft reboot instead of gc for bigger impact
      await this.ctx.com.runCommand(
        "import gc as __pe_gc; __pe_gc.collect(); del __pe_gc",
      );
    }

    // say where the files come from, a wrong sync folder is easy to miss
    this.logger.info(`Uploading project from ${syncDir[1]}`);

    void vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title:
          syncDir[0].length > 0
            ? l10n.t("Uploading project from {0}", syncDir[0])
            : l10n.t("Uploading project"),
        cancellable: true,
      },
      async (progress, token) => {
        token.onCancellationRequested(() => this.ctx.com.interruptExecution());

        // The upload library cannot select files without an extension:
        // it maps an empty entry to ".", which never matches. Such
        // files (requested with an empty syncFileTypes entry) are
        // therefore uploaded in a second phase with uploadFiles.
        const syncFileTypes = this.ctx.settings.getSyncFileTypes();
        const syncAllFileTypes = syncFileTypes.length === 0;
        const { fileTypes, includeExtensionless } =
          splitSyncFileTypes(syncFileTypes);
        const extensionlessFiles =
          !syncAllFileTypes && includeExtensionless
            ? findExtensionlessFiles(syncDir[1], ignoredSyncItems)
            : [];
        const projectPhase = syncAllFileTypes || fileTypes.length > 0;
        const phases =
          (projectPhase ? 1 : 0) + (extensionlessFiles.length > 0 ? 1 : 0);

        // no progress is reported when nothing changed, so only balance the
        // user-operation counter if a transfer actually started
        let started = false;
        const onProgress = (
          totalChunksCount: number,
          currentChunk: number,
          relativePath: string,
        ): void => {
          if (currentChunk === 1 && !started) {
            started = true;
            this.ctx.ui?.userOperationStarted();
          }
          this.logger.debug(
            "upload progress: " +
              `${currentChunk}/${totalChunksCount} - ${relativePath}`,
          );

          progress.report({
            increment: 100 / phases / totalChunksCount,
            message: relativePath,
          });
        };

        let failed = false;
        let uploaded = false;

        if (projectPhase) {
          const data = await this.ctx.com.uploadProject(
            syncDir[1],
            syncAllFileTypes ? [] : fileTypes,
            ignoredSyncItems,
            onProgress,
          );

          if (data === undefined) {
            if (started) {
              this.ctx.ui?.userOperationStopped();
            }

            return;
          }

          if (data.type === OperationResultType.commandResult) {
            if (data.result) {
              uploaded = true;
            } else {
              failed = true;
            }
          }
        }

        if (!failed && extensionlessFiles.length > 0) {
          this.logger.debug(
            `uploading extensionless files: ${extensionlessFiles.join(", ")}`,
          );

          const data = await this.ctx.com.uploadFiles(
            extensionlessFiles,
            "/",
            syncDir[1],
            onProgress,
          );

          if (data === undefined) {
            if (started) {
              this.ctx.ui?.userOperationStopped();
            }

            return;
          }

          if (data.type === OperationResultType.commandResult) {
            if (data.result) {
              uploaded = true;
            } else {
              failed = true;
            }
          }
        }

        if (started) {
          this.ctx.ui?.userOperationStopped();
        }

        if (failed) {
          void vscode.window.showErrorMessage(l10n.t("Project upload failed."));

          return;
        }

        if (uploaded) {
          void vscode.window.showInformationMessage(
            l10n.t("Project uploaded."),
          );
        }

        if (this.ctx.settings.getBoolean(SettingsKey.softResetAfterUpload)) {
          void vscode.commands.executeCommand(
            commandPrefix + "reset.soft.listen",
          );
        }
      },
    );
  }
}
