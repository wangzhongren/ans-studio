import { mainT } from "./i18n.ts";
import path from 'node:path';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import type { DirectRoleRoster } from '../../src/model/direct-delivery.ts';
import { deriveRoleDocuments, roleRosterDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { checkedDirectory, readRegular, writePrivate } from './direct-delivery-file-store.ts';

/** Only the trusted approval ledger supplies role metadata. Project files are verified before use. */
export async function persistApprovedProjectRoles(projectRoot: string, roster: DirectRoleRoster, isCurrent: () => boolean,
  signal: AbortSignal): Promise<void> {
  const version = roleRosterDigest(roster);
  const ensureCurrent = () => {
    if (!isCurrent()) throw new Error(mainT("main.directDelivery.workOrderChanged"));
  };
  for (const role of roster.roles) {
    ensureCurrent();
    const directory = (await checkedDirectory(projectRoot, ['.ans', 'roles', version, role.id], true))!;
    for (const doc of deriveRoleDocuments(role).documents) {
      ensureCurrent();
      await writePrivate(path.join(directory, path.posix.basename(doc.path)), Buffer.from(doc.content));
    }
  }
  ensureCurrent();
  const directory = (await checkedDirectory(projectRoot, ['.ans', 'roles']))!;
  const currentFile = path.join(directory, 'current.json');
  const next = Buffer.from(JSON.stringify({ schemaVersion: 1, version, roles: roster.roles.map(role => role.id) }, null, 2) + '\n');
  const previous = await readRegular(currentFile);
  ensureCurrent();
  if (!previous?.bytes.equals(next)) await atomicWrite(currentFile, next, { mode: 0o600, signal });
}
