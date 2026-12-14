import { fileURLToPath } from 'node:url';
import { BrowserWindow, screen, type IpcMainEvent } from 'electron';
import type { StartupChoice } from './startup-mode.ts';
import text from './startup-mode/labels.json' with { type: 'json' };

const page = new URL('./startup-mode/index.html', import.meta.url);
const preload = fileURLToPath(new URL('./startup-mode/preload.cjs', import.meta.url));
const icon = fileURLToPath(new URL('./assets/ans-studio-ans-icon.png', import.meta.url));

export function chooseStartupMode(locale: keyof typeof text) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(544, area.width);
  const height = Math.min(408, area.height);
  const win = new BrowserWindow({
    width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2),
    title: `ANS Studio · ${text[locale].heading}`, backgroundColor: '#10161e', icon,
    frame: false, show: false, resizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, navigateOnDragDrop: false },
  });
  const contents = win.webContents;
  const result = new Promise<StartupChoice | undefined>(resolve => {
    let done = false;
    let displayed = false;
    const finish = (choice?: StartupChoice) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(choice);
      if (!win.isDestroyed()) win.destroy();
    };
    const cancel = () => finish();
    const timer = setTimeout(cancel, 12_000);
    const trusted = (event: IpcMainEvent) => !done && !win.isDestroyed() && event.sender === contents
      && event.senderFrame === contents.mainFrame && event.senderFrame?.url === page.href;
    contents.ipc.on('startup:choice', (event, mode: unknown, remember: unknown) => {
      if (!trusted(event) || !displayed) return;
      if (mode === 'cancel') cancel();
      else if ((mode === 'standalone' || mode === 'background') && typeof remember === 'boolean') finish({ mode, remember });
    });
    contents.ipc.on('startup:ready', event => {
      if (!trusted(event) || displayed) return;
      displayed = true;
      clearTimeout(timer);
      win.show();
      win.focus();
    });
    contents.once('did-finish-load', () => {
      if (!done && contents.getURL() === page.href) contents.send('startup:labels', locale, text[locale]);
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); cancel(); }
    });
    contents.on('preload-error', cancel);
    contents.on('render-process-gone', cancel);
    win.on('page-title-updated', event => event.preventDefault());
    win.on('closed', cancel);
    void win.loadURL(page.href).catch(cancel);
  });
  return { win, result };
}
