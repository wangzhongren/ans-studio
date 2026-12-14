import { lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import type { ExternalAiMode } from './external-ai-launch-protocol.ts';

export type StartupMode = 'ask' | 'standalone' | 'background';
export type TrayAction = 'settings' | 'import';
export type StartupChoice = { mode: Exclude<StartupMode, 'ask'>; remember: boolean };
export const isStartupMode = (mode: unknown): mode is StartupMode =>
  mode === 'ask' || mode === 'standalone' || mode === 'background';

// Separate from the authorization store, the installed service stop flag and locale/judge preferences.
export async function startupPreferences(profile: string) {
  const directory = path.join(profile, 'ans');
  const file = path.join(directory, 'startup-mode.json');
  let mode: StartupMode = 'ask';
  try {
    const entry = await lstat(file);
    if (entry.isFile() && entry.nlink === 1 && entry.size <= 256) {
      const value: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (value && typeof value === 'object' && Object.keys(value).length === 2 && 'version' in value
          && value.version === 1 && 'mode' in value && isStartupMode(value.mode)) mode = value.mode;
    }
  } catch { /* Missing, malformed and inaccessible preferences all ask on ordinary startup. */ }
  let pending = Promise.resolve(true);
  return {
    get: () => mode,
    set(next: unknown, current: () => boolean = () => true) {
      if (!isStartupMode(next)) return Promise.resolve(false);
      pending = pending.then(async () => {
        if (!current()) return false;
        await mkdir(directory, { recursive: true, mode: 0o700 });
        if (!(await lstat(directory)).isDirectory() || !current()) return false;
        await atomicWrite(file, JSON.stringify({ version: 1, mode: next }), { mode: 0o600 });
        mode = next;
        return true;
      }).catch(() => false);
      return pending;
    },
    settled: () => pending,
  };
}

// The remembered choice affects only ordinary startup. Only a fresh local choice can undo a stop.
export function startupService(source: 'standalone' | 'remembered' | 'chosen' | 'external',
  stored: ExternalAiMode, available: boolean): ExternalAiMode | 'exit' {
  if (source === 'standalone') return 'windowed';
  if (source === 'external' && (!available || stored === 'paused')) return 'exit';
  if (!available) return 'windowed';
  return source === 'remembered' && stored === 'paused' ? 'paused' : 'background';
}

export async function writeServiceMode(modeFile: () => string, next: 'background' | 'paused') {
  const filename = modeFile();
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  if (modeFile() !== filename) throw new Error('MCP profile changed');
  await atomicWrite(filename, JSON.stringify(next), { mode: 0o600 });
}

export function createTrayActions(send: (action: TrayAction) => void) {
  let ready = false;
  const pending: TrayAction[] = [];
  return {
    push(action: TrayAction) {
      if (ready) send(action);
      else pending.push(action);
    },
    loading() { ready = false; },
    loaded() {
      ready = true;
      for (const action of pending.splice(0)) send(action);
    },
  };
}
