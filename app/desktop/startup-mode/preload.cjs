const { ipcRenderer } = require('electron');

// This sandbox owns the local DOM. Nothing is exposed to the page.
ipcRenderer.once('startup:labels', (_event, locale, text) => {
  const get = id => document.getElementById(id);
  document.documentElement.lang = locale;
  for (const field of ['heading', 'standaloneTitle', 'standaloneDetail', 'backgroundTitle', 'rememberLabel', 'hint'])
    get(field).textContent = text[field];
  get('backgroundDetail').textContent = process.platform === 'darwin' ? text.macDetail : text.backgroundDetail;
  get('close').setAttribute('aria-label', text.close);
  get('close').addEventListener('click', () => ipcRenderer.send('startup:choice', 'cancel'));
  for (const mode of ['standalone', 'background'])
    get(mode).addEventListener('click', () => ipcRenderer.send('startup:choice', mode, get('remember').checked));
  ipcRenderer.send('startup:ready');
});
