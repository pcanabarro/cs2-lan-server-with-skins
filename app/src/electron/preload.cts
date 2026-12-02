// Sandboxed preload (must be CommonJS). Exposes only what the UI needs from the desktop shell.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('cs2host', {
  /** Native "choose folder" dialog. Resolves to the path or null when cancelled. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('pick-folder'),
  /** App version shown in the footer. */
  version: (): Promise<string> => ipcRenderer.invoke('app-version'),
  /** Asks the updater to check now (it also checks on start and every 4 hours). */
  checkForUpdates: (): Promise<string> => ipcRenderer.invoke('check-updates'),
});
