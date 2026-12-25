import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopUpdaterBridge, UpdateStateSnapshot } from '../src/shared/updateTypes';

const bridge: DesktopUpdaterBridge = {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  getState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: (options) => ipcRenderer.invoke('updater:check', options),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  pauseDownload: () => ipcRenderer.invoke('updater:pause'),
  resumeDownload: () => ipcRenderer.invoke('updater:resume'),
  cancelDownload: () => ipcRenderer.invoke('updater:cancel'),
  switchToFullInstaller: () => ipcRenderer.invoke('updater:switch-full-installer'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  postponeUpdate: (version) => ipcRenderer.invoke('updater:postpone', version),
  setAutoCheck: (enabled) => ipcRenderer.invoke('updater:set-auto-check', enabled),
  consumePostUpdateReport: () => ipcRenderer.invoke('updater:consume-report'),
  openReleasePage: (url) => ipcRenderer.invoke('updater:open-release-page', url),
  onStateChange: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateStateSnapshot) => {
      callback(state);
    };
    ipcRenderer.on('updater:state-changed', listener);
    return () => {
      ipcRenderer.removeListener('updater:state-changed', listener);
    };
  },
  onOpenModal: (callback) => {
    const listener = () => {
      callback();
    };
    ipcRenderer.on('updater:open-modal', listener);
    return () => {
      ipcRenderer.removeListener('updater:open-modal', listener);
    };
  },
};

contextBridge.exposeInMainWorld('desktopUpdater', bridge);
