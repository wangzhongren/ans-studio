// Exercise the embedded drawer contract with an older capability set. Keep every
// other handler from the production preload. startup-modes.test.ts uses both
// current preloads unmodified and checks the standalone window and permissions.
const { contextBridge } = require("electron");
const expose = contextBridge.exposeInMainWorld;
contextBridge.exposeInMainWorld = (name, api) => {
  if (name !== "desktop") return expose(name, api);
  const { openSettings, onRuntimeConfigChanged, getStartupMode, setStartupMode, ...legacy } = api;
  return expose(name, legacy);
};
try {
  require("../../app/preload.cjs");
} finally {
  contextBridge.exposeInMainWorld = expose;
}
