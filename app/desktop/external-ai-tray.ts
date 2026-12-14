import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dialog, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import { atomicWrite } from '../../src/common/shared/atomic-write.ts';
import type { ExternalAiMode, LaunchGrant } from './external-ai-launch-protocol.ts';

const labels = {
  'zh-CN': {
    workbench: '打开 ANS Studio', start: '开启 MCP 后台服务', stop: '停止 MCP 服务',
    saving: '正在更新 MCP 服务', running: 'MCP 后台服务已开启', paused: 'MCP 服务已停止', windowed: 'MCP 随窗口运行',
    exit: '退出 ANS Studio', projects: '打开项目', none: '暂无已授权项目',
    saveFailed: '无法保存 MCP 服务状态，请重试。',
    copyConfiguration: '复制 MCP 配置', copyFailed: '无法复制 MCP 配置，请重试。',
  },
  'en-US': {
    workbench: 'Open ANS Studio', start: 'Start MCP background service', stop: 'Stop MCP service',
    saving: 'Updating MCP service', running: 'MCP background service is running', paused: 'MCP service is stopped', windowed: 'MCP runs with the window',
    exit: 'Quit ANS Studio', projects: 'Open project', none: 'No authorized projects',
    saveFailed: 'Could not save the MCP service setting. Please try again.',
    copyConfiguration: 'Copy MCP configuration', copyFailed: 'Could not copy the MCP configuration. Please try again.',
  },
} as const;

type Options = {
  icon: string;
  modeFile: () => string;
  locale: () => keyof typeof labels;
  mode: () => ExternalAiMode;
  setMode: (mode: ExternalAiMode) => void;
  projects: () => LaunchGrant[];
  openProject: (grant: LaunchGrant) => void;
  openWorkbench: () => void;
  copyConfiguration?: () => Promise<boolean>;
  quit: () => void;
  onSaveError: () => void;
};

export function createExternalAiTray(options: Options): Tray {
  const mac = process.platform === 'darwin';
  const image = mac ? nativeImage.createFromPath(fileURLToPath(new URL('./assets/ans-geometric-a-mint.png', import.meta.url))).resize({ width: 18 }) : options.icon;
  if (typeof image !== 'string') image.setTemplateImage(true);
  const tray = new Tray(image);
  let saving = false;

  function updateTooltip(): void {
    if (tray.isDestroyed()) return;
    const text = labels[options.locale()];
    const mode = options.mode();
    const detail = mode === 'background' ? text.running : text[mode];
    tray.setToolTip(`ANS Studio · ${detail}`);
  }

  async function changeService(mode: 'background' | 'paused'): Promise<void> {
    if (saving) return;
    saving = true;
    try {
      const filename = options.modeFile();
      await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
      if (options.modeFile() !== filename) throw new Error('MCP profile changed');
      await atomicWrite(filename, JSON.stringify(mode), { mode: 0o600 });
      options.setMode(mode);
      updateTooltip();
    } catch {
      options.onSaveError();
      if (!tray.isDestroyed()) dialog.showErrorBox('ANS Studio', labels[options.locale()].saveFailed);
    } finally { saving = false; }
  }

  function projectItems(): MenuItemConstructorOptions[] {
    const projects = options.projects().map(grant => ({ grant, name: path.basename(grant.projectRoot) }));
    const nameCounts = new Map<string, number>();
    for (const { name } of projects) nameCounts.set(name.toLowerCase(), (nameCounts.get(name.toLowerCase()) ?? 0) + 1);
    return projects.sort((left, right) => left.name.localeCompare(right.name) || left.grant.projectRoot.localeCompare(right.grant.projectRoot))
      .map(({ grant, name }) => {
        const label = nameCounts.get(name.toLowerCase()) === 1 ? name : grant.projectRoot;
        return { label: mac ? label : label.replaceAll('&', '&&'), click: () => options.openProject(grant) };
      });
  }

  function openMenu(): void {
    const text = labels[options.locale()];
    const items = projectItems();
    const mode = options.mode();
    const service = mode === 'background' ? text.running : text[mode];
    const actions: MenuItemConstructorOptions[] = [];
    if (mode !== 'background') actions.push({ label: text.start, enabled: !saving, click: () => { void changeService('background'); } });
    if (mode !== 'paused') actions.push({ label: text.stop, enabled: !saving, click: () => { void changeService('paused'); } });
    tray.popUpContextMenu(Menu.buildFromTemplate([
      { label: text.workbench, click: options.openWorkbench },
      { label: text.projects, submenu: items.length ? items : [{ label: text.none, enabled: false }] },
      { label: text.copyConfiguration, enabled: mode !== 'paused' && !saving && !!options.copyConfiguration,
        click: () => { void options.copyConfiguration?.().then(copied => {
          if (!copied && !tray.isDestroyed()) dialog.showErrorBox('ANS Studio', text.copyFailed);
        }); } },
      { type: 'separator' },
      { label: saving ? text.saving : service, enabled: false },
      ...actions,
      { type: 'separator' },
      { label: text.exit, click: options.quit },
    ]));
  }
  updateTooltip();
  tray.on('click', mac ? openMenu : options.openWorkbench);
  tray.on('right-click', openMenu);
  return tray;
}
