import path from "node:path";
import type { ClaimFileWriteFn, OperatorPrompt, ProjectDependencyInstallFn, ProjectDependencyReceipt } from "../../src/model/runtime.ts";
import { checkedFile, coversFile, fileDigest, isAddress, portableFilePath, readRegular, writePrivate } from "./direct-delivery-file-store.ts";
import { prepareDirectProjectDependencies } from "./direct-delivery-dependency-managers.ts";
import type { DesktopOperatorChannelFn } from "./operator-channel.ts";

type InstallContext = Parameters<ProjectDependencyInstallFn>[1];
type InstallerScope = {
  root: string;
  paths: readonly string[];
  projectRoot: string;
  roleId: string;
  runtime: NonNullable<Parameters<DesktopOperatorChannelFn>[1]>["runtime"];
  review: DesktopOperatorChannelFn;
  signal: AbortSignal;
  current(turnId: string): boolean;
  claimWrite: ClaimFileWriteFn;
  record(receipt: ProjectDependencyReceipt): void;
  recordFailure(request: { manager: string; turnId: string; toolCallId: string; message: string }): void;
};

const maxAttempts = 4;
const staleMessage = "The dependency request or its work order changed. No further installation or publication is authorized.";
const unsafeOutput = "The application could not verify the approved dependency outputs.";
const fileData = async (root: string, file: string) => {
  const target = await checkedFile(root, file);
  return target ? readRegular(target) : undefined;
};

function readableFailure(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : "The dependency operation could not be settled.";
}

export function makeDirectDependencyInstaller(
  scope: InstallerScope,
  prepare = prepareDirectProjectDependencies,
): ProjectDependencyInstallFn {
  const used = new Set<string>();
  let busy = false;
  return async (request, call: InstallContext) => {
    const signal = call.signal ? AbortSignal.any([scope.signal, call.signal]) : scope.signal;
    const current = () => !signal.aborted && scope.current(call.turnId);
    if (call.roleId !== scope.roleId || !isAddress(call.toolCallId) || !isAddress(call.turnId) || !current()) {
      return { ok: false, message: staleMessage };
    }
    if (busy || used.has(call.toolCallId) || used.size >= maxAttempts) {
      return { ok: false, message: "A dependency request is already running, repeated, or exceeds the current turn's request limit." };
    }
    used.add(call.toolCallId);
    busy = true;
    const fail = (message: string) => {
      if (current()) scope.recordFailure({ manager: request.manager, turnId: call.turnId, toolCallId: call.toolCallId, message });
      return { ok: false, message };
    };
    try {
      const prepared = await prepare(scope.root, request, scope.paths, scope.projectRoot);
      if (!prepared.ok) return fail(prepared.message);
      const stage = prepared.value;
      try {
        if (!current() || !await stage.isCurrent() || !current()) return fail(staleMessage);
        const approvedOutputs = [stage.lockPath, ...(request.exports ?? []).map(entry => entry.target)];
        const [first] = stage.commands;
        if (!first?.length) return fail(unsafeOutput);
        const steps = stage.commands.map(argv => argv.map(arg => JSON.stringify(arg)).join(" ")).join("\n");
        const automaticApproval = stage.automaticApproval;
        const prompt: OperatorPrompt = {
          command: first.join(" "),
          argv: [...first],
          cwd: scope.root,
          roleId: scope.roleId,
          toolCallId: call.toolCallId,
          ...(!automaticApproval ? { manualOnly: true } : {}),
          reason: [
            "Install the work order's approved project dependencies in application-owned isolation.",
            ...(automaticApproval?.reviewNotes ?? []),
            "Approved packages: " + stage.packages.join(", "),
            "Manifest SHA-256: " + stage.manifestSha256,
            "Application installation directory: " + stage.cwd,
            "Authorized output files: " + approvedOutputs.join(", "),
            "Exact application commands:\n" + steps,
          ].join("\n"),
        };
        const reply = await scope.review(prompt, { projectRoot: scope.projectRoot, roleId: scope.roleId, runtime: scope.runtime,
          signal, directWorkerRoot: scope.root, projectDependencyInstall: true, ...(automaticApproval ? { judge: async (input, judgeSignal) => {
            if (judgeSignal?.aborted || input.toolCallId !== call.toolCallId || input.roleId !== scope.roleId
              || input.cwd !== scope.root || input.argv.length !== first.length || input.argv.some((arg, i) => arg !== first[i])
              || !current() || !await stage.isCurrent() || !current()) {
              return { verdict: "deny", reasonCode: "dependency-request-stale", reason: staleMessage };
            }
            return { verdict: "allow", reasonCode: "application-isolated-dependency",
              reason: "The application verified the current work order, pinned inputs and isolated install commands." };
          } } : {}) });
        if (reply?.outcome !== "allow") return fail(reply?.reason || "The dependency installation was not approved.");
        if (!current() || !await stage.isCurrent() || !current()) return fail(staleMessage);
        const installed = await stage.execute(signal);
        if (!installed.ok) return fail(installed.message);
        const { files, lockSha256 } = installed.value;
        if (!current() || !await stage.isCurrent() || !current()) return fail(staleMessage);
        const expected = new Set(approvedOutputs);
        if (files.length !== expected.size || !files.some(file => file.path === stage.lockPath && file.sha256 === lockSha256)
          || files.some(file => !expected.delete(file.path) || !portableFilePath(file.path) || file.path.endsWith("/")
            || !coversFile(file.path, scope.paths) || fileDigest(file.bytes) !== file.sha256)) return fail(unsafeOutput);
        const ordered = [...files.filter(file => file.path !== stage.lockPath), ...files.filter(file => file.path === stage.lockPath)];
        for (const file of ordered) {
          const original = await fileData(scope.root, file.path);
          if (original && original.hash !== file.sha256) return fail(`The output ${file.path} already has different content. Choose another approved path or correct the manifest and lockfile.`);
        }
        for (const file of ordered) {
          if (!current() || !await stage.isCurrent() || !current()) return fail(staleMessage);
          const targetPath = await checkedFile(scope.root, file.path, true);
          if (!targetPath) return fail(unsafeOutput);
          const original = await readRegular(targetPath);
          if (original && original.hash !== file.sha256) return fail(`The output ${file.path} changed after approval. Nothing was overwritten.`);
          const claim = await scope.claimWrite({
            operation: "write", targetPath, contentSha256: file.sha256, signal,
            operationId: fileDigest(JSON.stringify(["project-dependency", call.turnId, call.toolCallId, file.path])),
          });
          if (!claim.ok) return fail(claim.message);
          let outcome: "not-started" | "unknown" | "succeeded" = "not-started";
          try {
            if (!current() || !await stage.isCurrent() || !current()) return fail(staleMessage);
            if (await checkedFile(scope.root, file.path) !== targetPath || !current()) return fail(unsafeOutput);
            if (!original) {
              outcome = "unknown";
              await writePrivate(targetPath, file.bytes, 0o600, scope.root,
                async () => current() && await stage.isCurrent() && await checkedFile(scope.root, file.path) === targetPath && current());
            }
            // A previous attempt may have published these bytes before settling its claim.
            if ((await fileData(scope.root, file.path))?.hash !== file.sha256 || !current()) return fail(unsafeOutput);
            outcome = "succeeded";
          } finally {
            await claim.value.finish(outcome, file.sha256);
          }
        }
        if ((await fileData(scope.root, stage.manifestPath))?.hash !== stage.manifestSha256) return fail(staleMessage);
        for (const file of ordered) {
          if ((await fileData(scope.root, file.path))?.hash !== file.sha256) return fail(unsafeOutput);
        }
        if (!current()) return fail(staleMessage);
        scope.record({ manager: stage.manager, manifestPath: stage.manifestPath, manifestSha256: stage.manifestSha256,
          lockPath: stage.lockPath, lockSha256, approvedBy: reply.operatorId || "operator",
          turnId: call.turnId, toolCallId: call.toolCallId, files: files.map(({ bytes: _bytes, ...file }) => file) });
        return { ok: true, message: `The application installed the approved dependencies. Verified files: ${files.map(file => file.path).join(", ")}.` };
      } finally {
        await stage.dispose().catch(() => undefined);
      }
    } catch (error) {
      return fail(readableFailure(error));
    } finally {
      busy = false;
    }
  };
}
