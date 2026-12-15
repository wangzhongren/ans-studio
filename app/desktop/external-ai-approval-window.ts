import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { LaunchGrant } from './external-ai-launch-protocol.ts';

const page = new URL('./external-ai-approval/index.html', import.meta.url);
const preload = fileURLToPath(new URL('./external-ai-approval/preload.cjs', import.meta.url));
const icon = fileURLToPath(new URL('./assets/ans-studio-ans-icon.png', import.meta.url));
const loadTimeout = 10_000;
const approvalWindows = new WeakSet<BrowserWindow>();

const labels = {
  'zh-CN': {
    title: 'MCP 项目授权', heading: '允许外部 AI 访问这个项目吗？',
    directoryLabel: '项目目录', runtimeLabel: '引擎', allow: '允许此项目', deny: '拒绝', close: '关闭授权窗口',
  },
  'en-US': {
    title: 'MCP project access', heading: 'Allow external AI to access this project?',
    directoryLabel: 'Project folder', runtimeLabel: 'Runtime', allow: 'Allow this project', deny: 'Decline', close: 'Close project access dialog',
  },
} as const;

const decisionLabels = {
  'zh-CN': {
    title: 'MCP 决策授权', heading: '允许外部 AI 代为处理这个项目的工单吗？',
    scope: '此授权适用于当前 MCP 配置。外部 AI 可决定执行契约、修订和工单异常的处理，也可在独立验收通过后批准写回项目。不包括命令审批。',
    duration: '仅本次后台服务有效。撤销项目授权、从托盘停止 MCP 服务或退出 ANS Studio 即可收回决策权。',
    allow: '允许代为决策', close: '关闭决策授权窗口',
  },
  'en-US': {
    title: 'MCP decision access', heading: 'Let external AI decide work orders for this project?',
    scope: 'This MCP configuration can decide contracts, revisions and issues, and approve writing changes to this project after independent acceptance. Command approval is excluded.',
    duration: 'Valid for this service session only. Revoke project access, stop MCP from the tray or quit ANS Studio to withdraw permission.',
    allow: 'Allow decisions', close: 'Close decision access dialog',
  },
} as const;

export const isProjectApprovalWindow = (win: BrowserWindow): boolean => approvalWindows.has(win);

export function showProjectApproval(locale: keyof typeof labels, directory: string, runtime: LaunchGrant['runtime'], signal: AbortSignal,
  kind: 'project' | 'decision' = 'project'): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const details = { ...labels[locale], ...(kind === 'decision' && decisionLabels[locale]),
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
