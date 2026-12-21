import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dialog, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import type { ExternalAiMode, LaunchGrant } from './external-ai-launch-protocol.ts';
import type { TrayAction } from './startup-mode.ts';
import labels from './startup-mode/tray.json' with { type: 'json' };

type Options = {
  icon: string;
  locale: () => keyof typeof labels;
  mode: () => ExternalAiMode;
  setMode: (mode: 'background' | 'paused') => Promise<void>;
  projects: () => LaunchGrant[];
  status: (grant: LaunchGrant) => keyof typeof labels['en-US']['status'];
  openProject: (grant: LaunchGrant) => void;
  openWorkbench: (action?: TrayAction) => void;
  openSettings: () => void;
  copyConfiguration?: () => Promise<boolean>;
  quit: () => void;
  onSaveError: () => void;
};

export function updateTrayTooltip(tray: Tray, locale: keyof typeof labels, mode: ExternalAiMode): void {
  if (tray.isDestroyed()) return;
  const text = labels[locale];
  const detail = mode === 'background' ? text.running : text[mode];
  tray.setToolTip(`ANS Studio · ${detail}`);
}

export function createExternalAiTray(options: Options, platform: NodeJS.Platform = process.platform): Tray {
  const mac = platform === 'darwin';
  const image = mac ? nativeImage.createFromPath(fileURLToPath(new URL('./assets/ans-geometric-a-mint.png', import.meta.url))).resize({ width: 18 }) : options.icon;
  if (typeof image !== 'string') image.setTemplateImage(true);
  const tray = new Tray(image);
  let saving = false;

  const updateTooltip = () => updateTrayTooltip(tray, options.locale(), options.mode());

  async function changeService(mode: 'background' | 'paused'): Promise<void> {
    if (saving) return;
    saving = true;
    try {
      await options.setMode(mode);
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
        const project = nameCounts.get(name.toLowerCase()) === 1 ? name : grant.projectRoot;
        const label = `${project || grant.projectRoot} · ${labels[options.locale()].status[options.status(grant)]}`;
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
    if (mode === 'background') actions.push({ label: text.stop, enabled: !saving, click: () => { void changeService('paused'); } });
    tray.popUpContextMenu(Menu.buildFromTemplate([
      { label: text.workbench, click: () => options.openWorkbench() },
      { label: text.import, click: () => options.openWorkbench('import') },
      { label: text.projects, submenu: items.length ? items : [{ label: text.none, enabled: false }] },
      { label: text.settings, click: options.openSettings },
      { type: 'separator' },
      { label: saving ? text.saving : service, enabled: false },
      ...actions,
      { label: text.copyConfiguration, enabled: mode === 'background' && !saving && !!options.copyConfiguration,
        click: () => { void options.copyConfiguration?.().then(copied => {
          if (!copied && !tray.isDestroyed()) dialog.showErrorBox('ANS Studio', text.copyFailed);
        }); } },
      { type: 'separator' },
      { label: text.exit, click: options.quit },
    ]));
  }
  try {
    updateTooltip();
    tray.on('click', mac ? openMenu : () => options.openWorkbench());
    tray.on('right-click', openMenu);
  } catch (error) { tray.destroy(); throw error; }
  return tray;
}
