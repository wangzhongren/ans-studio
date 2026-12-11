import path from "node:path";

type Claim = { key: string; root: string };

function claimFor(canonicalRoot: string): Claim {
  const root = path.normalize(canonicalRoot);
  return { root, key: process.platform === "win32" ? root.toLowerCase() : root };
}

/** Each window can hold its visible project and at most one directory awaiting import. */
export function createProjectWindowRegistry<Window extends object>() {
  const owners = new Map<string, Window>();
  const active = new Map<Window, Claim>();
  const pending = new Map<Window, Claim>();

  function releasePending(window: Window, canonicalRoot?: string): void {
    const claim = pending.get(window);
    if (!claim || (canonicalRoot !== undefined && claim.key !== claimFor(canonicalRoot).key)) return;
    pending.delete(window);
    owners.delete(claim.key);
  }

  return {
    owner(canonicalRoot: string): Window | undefined { return owners.get(claimFor(canonicalRoot).key); },
    reserve(window: Window, canonicalRoot: string): Window | undefined {
      const claim = claimFor(canonicalRoot);
      const owner = owners.get(claim.key);
      if (owner && owner !== window) return owner;
      releasePending(window);
      if (active.get(window)?.key !== claim.key) {
        pending.set(window, claim);
        owners.set(claim.key, window);
      }
    },
    commit(window: Window, canonicalRoot: string): Window | undefined {
      const claim = claimFor(canonicalRoot);
      const owner = owners.get(claim.key);
      if (owner && owner !== window) return owner;
      const previous = active.get(window);
      if (previous?.key === claim.key) return;
      releasePending(window);
      if (previous) owners.delete(previous.key);
      active.set(window, claim);
      owners.set(claim.key, window);
    },
    releasePending,
    release(window: Window): string | undefined {
      releasePending(window);
      const claim = active.get(window);
      if (claim) {
        active.delete(window);
        owners.delete(claim.key);
      }
      return claim?.root;
    },
  };
}
