const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('projectApproval', {
  details: () => ipcRenderer.invoke('project-approval:details'),
  ready: () => ipcRenderer.send('project-approval:ready'),
  decide: (approved) => ipcRenderer.send('project-approval:decision', approved === true),
});
