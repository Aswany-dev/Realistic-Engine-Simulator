import { app, BrowserWindow, Menu, ipcMain, protocol, shell } from 'electron';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { RELEASE_CONFIG, getReleasesPageUrl } from '../src/shared/releaseConfig';
import { validateGitHubPageUrl } from '../src/shared/updateSecurity';
import { UpdateManager } from './updater/UpdateManager';

const APP_SCHEME = 'app';
const APP_HOST = 'realistic-engine-simulator';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

// Must be called before app.whenReady() so AudioWorklet, setSinkId, and localStorage have a secure context.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let updateManager: UpdateManager | null = null;

function resolveAppVersion(): string {
  try {
    const pkgRaw = readFileSync(join(app.getAppPath(), 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { version?: string };
    if (typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fall through to Electron binary metadata
  }
  return app.getVersion() || __APP_VERSION__;
}

function getDistDir(): string {
  return resolve(app.getAppPath(), 'dist');
}

function getHelperScriptPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'updater', 'apply-update.ps1');
  }
  return resolve(app.getAppPath(), 'electron', 'updater', 'apply-update.ps1');
}

function getInstallDir(): string {
  if (app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE) {
    return dirname(app.getPath('exe'));
  }
  return app.getAppPath();
}

function getAppManifestPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'app-manifest.json');
  }
  return join(app.getAppPath(), 'resources', 'app-manifest.json');
}

function registerAppProtocol(): void {
  const distDir = getDistDir();

  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const reqUrl = new URL(request.url);
      if (reqUrl.hostname !== APP_HOST) {
        return new Response('Forbidden', { status: 403 });
      }

      const decodedPath = decodeURIComponent(reqUrl.pathname);
      const safeRelative = normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
      const candidate = resolve(join(distDir, safeRelative === '/' ? 'index.html' : safeRelative));

      if (!candidate.startsWith(distDir)) {
        return new Response('Forbidden', { status: 403 });
      }

      let target = candidate;
      try {
        const info = await stat(candidate);
        if (!info.isFile()) {
          target = join(distDir, 'index.html');
        }
      } catch {
        target = join(distDir, 'index.html');
      }

      const bytes = await readFile(target);
      const ext = extname(target).toLowerCase();
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

function buildApplicationMenu(): void {
  const appVersion = resolveAppVersion();
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Check for Updates...',
          click: () => {
            void updateManager?.checkForUpdates({ silent: false });
            mainWindow?.webContents.send('updater:open-modal');
          },
        },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'GitHub Releases',
          click: () => {
            void shell.openExternal(getReleasesPageUrl());
          },
        },
        {
          label: `About ${RELEASE_CONFIG.appName} (v${appVersion})`,
          click: () => {
            void shell.openExternal(
              `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}`
            );
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(): BrowserWindow {
  const iconPath = app.isPackaged
    ? join(app.getAppPath(), 'dist', 'favicon.png')
    : resolve(app.getAppPath(), 'build', 'icon.png');

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0D0F12',
    title: `${RELEASE_CONFIG.appName} — v${resolveAppVersion()}`,
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(APP_ORIGIN)) {
      event.preventDefault();
      if (targetUrl.startsWith('https://')) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  void win.loadURL(`${APP_ORIGIN}/`);
  return win;
}

function registerIpcHandlers(manager: UpdateManager): void {
  ipcMain.handle('app:get-info', () => ({
    version: resolveAppVersion(),
    isDesktop: true,
    isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
    platform: process.platform,
    arch: process.arch,
    userDataPath: app.getPath('userData'),
  }));

  ipcMain.handle('updater:get-state', () => manager.getState());
  ipcMain.handle('updater:check', (_e, options?: { silent?: boolean }) => manager.checkForUpdates(options));
  ipcMain.handle('updater:download', () => manager.downloadUpdate());
  ipcMain.handle('updater:pause', () => manager.pauseDownload());
  ipcMain.handle('updater:resume', () => manager.resumeDownload());
  ipcMain.handle('updater:cancel', () => manager.cancelDownload());
  ipcMain.handle('updater:switch-full-installer', () => manager.switchToFullInstaller());
  ipcMain.handle('updater:install', () => manager.installUpdate());
  ipcMain.handle('updater:postpone', (_e, version: string) => manager.postponeUpdate(version));
  ipcMain.handle('updater:set-auto-check', (_e, enabled: boolean) => manager.setAutoCheck(enabled));
  ipcMain.handle('updater:consume-report', () => manager.consumePostUpdateReport());
  ipcMain.handle('updater:open-release-page', async (_e, url?: string) => {
    const target = typeof url === 'string' && validateGitHubPageUrl(url) ? url : getReleasesPageUrl();
    await shell.openExternal(target);
    return true;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(async () => {
    registerAppProtocol();
    buildApplicationMenu();

    updateManager = new UpdateManager({
      currentVersion: resolveAppVersion(),
      userDataPath: app.getPath('userData'),
      currentExePath: app.getPath('exe'),
      portableExecutablePath: process.env.PORTABLE_EXECUTABLE_FILE ?? null,
      helperScriptPath: getHelperScriptPath(),
      installDir: getInstallDir(),
      appManifestPath: getAppManifestPath(),
      onBeforeQuitForInstall: () => {
        app.quit();
      },
      onStateChange: (snapshot) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('updater:state-changed', snapshot);
        }
      },
    });

    await updateManager.init();
    registerIpcHandlers(updateManager);
    mainWindow = createMainWindow();

    // Non-blocking startup check when enabled in user preferences
    if (updateManager.getState().autoCheckOnStartup) {
      setTimeout(() => {
        void updateManager?.checkForUpdates({ silent: true });
      }, 3500);
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
