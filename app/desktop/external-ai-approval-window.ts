import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { LaunchGrant } from './external-ai-launch-protocol.ts';
import text from './external-ai-approval/labels.json' with { type: 'json' };

const page = new URL('./external-ai-approval/index.html', import.meta.url);
const preload = fileURLToPath(new URL('./external-ai-approval/preload.cjs', import.meta.url));
const icon = fileURLToPath(new URL('./assets/ans-studio-ans-icon.png', import.meta.url));
const loadTimeout = 10_000;
const approvalWindows = new WeakSet<BrowserWindow>();

export const isProjectApprovalWindow = (win: BrowserWindow): boolean => approvalWindows.has(win);

export function showProjectApproval(locale: keyof typeof text, directory: string, runtime: LaunchGrant['runtime'], signal: AbortSignal,
  kind: 'project' | 'decision' = 'project'): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const details = { ...text[locale].project, ...(kind === 'decision' && text[locale].decision),
    locale, directory, runtime: { claude: 'Claude', codex: 'Codex', pi: 'Pi' }[runtime] };
  return new Promise<boolean>((resolve) => {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(544, area.width);
    const height = Math.min(kind === 'decision' ? 520 : 332, area.height);
    const win = new BrowserWindow({
      width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2),
      frame: false, show: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      title: `ANS Studio · ${details.title}`, backgroundColor: '#10161e', icon, alwaysOnTop: true,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, navigateOnDragDrop: false },
    });
    approvalWindows.add(win);
    const contents = win.webContents;
    let answered = false;
    let displayed = false;
    const finish = (approved: boolean) => {
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (!win.isDestroyed()) win.destroy();
      resolve(approved && displayed && !signal.aborted);
    };
    const abort = () => finish(false);
    const timer = setTimeout(abort, loadTimeout);
    signal.addEventListener('abort', abort, { once: true });
    const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => !answered && !signal.aborted && !win.isDestroyed()
      && event.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame?.url === page.href;

    contents.ipc.handle('project-approval:details', (event) => trusted(event) ? details : null);
    contents.ipc.on('project-approval:ready', (event) => {
      if (!trusted(event) || displayed) return;
      displayed = true;
      clearTimeout(timer);
      win.show();
      if (process.platform === 'darwin') app.focus({ steal: true });
      win.focus();
    });
    contents.ipc.on('project-approval:decision', (event, decision: unknown) => {
      if (trusted(event) && displayed && typeof decision === 'boolean') finish(decision);
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    contents.on('preload-error', abort);
    contents.on('render-process-gone', abort);
    win.on('page-title-updated', (event) => event.preventDefault());
    win.on('closed', abort);
    if (signal.aborted) abort();
    else void win.loadURL(page.href).catch(abort);
  });
}
