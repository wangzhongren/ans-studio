import { mainT } from "./i18n.ts";
import { lstat } from "node:fs/promises";
import { userInfo } from "node:os";
import path from "node:path";
import {
  checkedDirectory, checkedRoot, fileDigest, FileDeliveryError, includesPath, readJson, requireFileCondition, same, stable, writeJson,
} from "./direct-delivery-file-store.ts";

type Address = { profileRoot: string; projectRoot: string; deliveryId: string; operationId: string };
type Placement = { version: 1; localAppData: string; owner: string; device: string; inode: string };
type Workspace = { root: string; staging: string };

const placementName = "placement.json";
const maxWindowsCwd = 240; // Leave room below the Win32 child working-directory limit.

function workerLocation(address: Address, localAppData: string) {
  const profile = fileDigest(address.profileRoot.toLowerCase());
  const owner = fileDigest(stable([profile, address.projectRoot.toLowerCase(), address.deliveryId, address.operationId]));
  const segments = ["ANSW", profile.slice(0, 16), owner.slice(0, 24)];
  const location = path.join(localAppData, ...segments);
  const root = path.join(location, "w");
  requireFileCondition(root.length <= maxWindowsCwd, "delivery-worker-cwd-too-long",
    mainT("main.directDelivery.workerPathLength", { length: root.length, limit: maxWindowsCwd }));
  requireFileCondition(!includesPath(address.projectRoot, location) && !includesPath(location, address.projectRoot)
    && !includesPath(address.profileRoot, location) && !includesPath(location, address.profileRoot),
  "delivery-worker-root-overlap", mainT("main.directDelivery.windowsWorkerRootOverlap"));
  return { owner, segments, location, root, staging: path.join(location, "s") };
}

async function currentUserLocalDirectory(directory: string | undefined): Promise<string> {
  const unavailable = mainT("main.directDelivery.windowsWorkerRootUnavailable");
  requireFileCondition(directory && /^[A-Za-z]:\\$/.test(path.parse(directory).root), "delivery-worker-local-root-unavailable", unavailable);
  try {
    const userRoot = await checkedRoot(userInfo().homedir);
    const relative = path.relative(userRoot, directory);
    requireFileCondition(relative && includesPath(userRoot, directory), "delivery-worker-local-root-unavailable", unavailable);
    const canonical = await checkedDirectory(userRoot, relative.split(path.sep));
    requireFileCondition(canonical && same(canonical, directory), "delivery-worker-local-root-unavailable", unavailable);
    return canonical;
  } catch {
    throw new FileDeliveryError("delivery-worker-local-root-unavailable", unavailable);
  }
}

async function fileIdentity(root: string) {
  const info = await lstat(await checkedRoot(root), { bigint: true });
  return { device: String(info.dev), inode: String(info.ino) };
}

function legacyWorkspace(dir: string): Workspace {
  return { root: path.join(dir, "workspace"), staging: path.join(dir, "staging") };
}

export async function readWorkerWorkspace(address: Address, dir: string, boundRoot: string): Promise<Workspace> {
  const placement = await readJson<Placement>(path.join(dir, placementName));
  if (!placement) {
    const legacy = legacyWorkspace(dir);
    requireFileCondition(same(legacy.root, boundRoot), "delivery-worker-binding-drift", mainT("main.directDelivery.workerWorkspaceMismatch"));
    return legacy;
  }
  requireFileCondition(process.platform === "win32" && placement.version === 1, "delivery-worker-binding-drift", mainT("main.directDelivery.workerWorkspaceRecordInvalid"));
  const location = workerLocation(address, placement.localAppData);
  requireFileCondition(placement.owner === location.owner && same(location.root, boundRoot),
    "delivery-worker-binding-drift", mainT("main.directDelivery.workerWorkspaceMismatch"));
  return { root: location.root, staging: location.staging };
}

export async function verifyWorkerWorkspace(address: Address, dir: string, boundRoot: string): Promise<Workspace> {
  const workspace = await readWorkerWorkspace(address, dir, boundRoot);
  const placement = await readJson<Placement>(path.join(dir, placementName));
  if (placement) {
    const localAppData = await currentUserLocalDirectory(placement.localAppData);
    const location = workerLocation(address, localAppData);
    const canonical = await checkedDirectory(localAppData, [...location.segments, "w"]);
    requireFileCondition(canonical && same(canonical, boundRoot), "delivery-worker-binding-drift", mainT("main.directDelivery.workerWorkspaceMissing"));
    const identity = await fileIdentity(canonical);
    requireFileCondition(identity.device === placement.device && identity.inode === placement.inode,
      "delivery-worker-binding-drift", mainT("main.directDelivery.workerWorkspaceMoved"));
  } else await checkedRoot(workspace.root);
  return workspace;
}

export async function prepareWorkerWorkspace(address: Address, dir: string, configuredLocalAppData: string | undefined): Promise<Workspace> {
  if (process.platform !== "win32") {
    await checkedDirectory(dir, ["workspace"], true);
    await checkedDirectory(dir, ["staging"], true);
    return legacyWorkspace(dir);
  }
  const placementFile = path.join(dir, placementName);
  const prior = await readJson<Placement>(placementFile);
  const localAppData = await currentUserLocalDirectory(prior?.localAppData ?? configuredLocalAppData);
  const location = workerLocation(address, localAppData);
  if (prior) {
    const verified = await verifyWorkerWorkspace(address, dir, location.root);
    await checkedDirectory(location.location, ["s"], true);
    return verified;
  }
  try {
    // Inherit the current user's LocalAppData ACL. Only hashes are used in the short directory hierarchy.
    await checkedDirectory(localAppData, [...location.segments, "w"], true);
    await checkedDirectory(localAppData, [...location.segments, "s"], true);
  } catch (error) {
    const reason = error instanceof FileDeliveryError ? error.message : (error as NodeJS.ErrnoException).code ?? mainT("main.directDelivery.workerWorkspaceAccessDenied");
    throw new FileDeliveryError("delivery-worker-local-root-unavailable", mainT("main.directDelivery.workerWorkspaceCreateFailed", { reason }));
  }
  await writeJson(placementFile, { version: 1, localAppData, owner: location.owner, ...await fileIdentity(location.root) } satisfies Placement);
  return { root: location.root, staging: location.staging };
}
