// The desktop has one admission lane. A final publication can overlap neither
// a registry replacement nor a binding switch for a participating project.
const busy = new Map<string, Promise<void>>();

export function jointBusy(identity: string) {
  return busy.has(identity);
}

export async function withJointCommit<T>(projects: string[], commit: () => Promise<T>): Promise<T> {
  const keys = [...new Set(projects)].sort();
  for (;;) {
    const prior = keys.map(key => busy.get(key)).find(Boolean);
    if (!prior) break;
    await prior;
  }
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  for (const key of keys) busy.set(key, done);
  try { return await commit(); }
  finally {
    for (const key of keys) busy.delete(key);
    release();
  }
}
