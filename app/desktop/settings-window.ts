import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { getRuntimeSettingsDefinition } from "../../src/common/shared/runtime-settings.ts";
import { isRuntimeKind } from "./runtime-config.ts";
import { isStartupMode } from "./startup-mode.ts";

type Source = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;

export function trustedSettingsFrame(win: BrowserWindow, event: Source, allowed: readonly string[]): boolean {
  try {
    if (win.isDestroyed() || win.webContents.isDestroyed() || event.sender !== win.webContents) return false;
    const frame = event.senderFrame;
    return !!frame && frame === win.webContents.mainFrame && frame.url === win.webContents.getURL() && allowed.includes(frame.url);
  } catch { return false; } // A frame can detach before a queued invocation runs.
}

function exact(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function validFields(runtime: unknown, updates: unknown): boolean {
  if (!isRuntimeKind(runtime) || runtime === "demo" || !updates || typeof updates !== "object" || Array.isArray(updates)) return false;
  const definition = getRuntimeSettingsDefinition(runtime);
  return Object.keys(updates).every(key => definition?.fields.some(field => field.key === key));
}

/** Separate renderer capabilities even when the two windows use the same HTML. */
export function validSettingsRequest(channel: string, args: readonly unknown[], settings: boolean): boolean {
  const [input] = args;
  switch (channel) {
    case "preferences:get":
    case "preferences:get-startup-mode": return !args.length;
    case "preferences:set-locale": return args.length === 1 && exact(input, "locale");
    case "preferences:set-startup-mode": return args.length === 1 && isStartupMode(input);
    case "runtime-config:get": return args.length === 1 && exact(input, "runtime") && isRuntimeKind(input.runtime)
      && (!settings || input.runtime !== "demo");
    case "runtime-config:save": return args.length === 1 && exact(input, "runtime", "updates") && validFields(input.runtime, input.updates);
    case "settings:open": return !settings && args.length <= 1 && (input === undefined || (isRuntimeKind(input) && input !== "demo"));
    case "pi-config:get": return !settings && !args.length;
    case "pi-config:save": return !settings && args.length === 1 && exact(input, "updates") && validFields("pi", input.updates);
    default: return false;
  }
}
