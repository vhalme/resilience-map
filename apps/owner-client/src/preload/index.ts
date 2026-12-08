import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type OwnerApi } from '../shared/api.ts';

/**
 * The only door between the window and the main process (ADR 0022 decision 4): a few named
 * functions, each one IPC call. The window gets `window.owner`, never ipcRenderer itself.
 */
const api: OwnerApi = {
  status: () => ipcRenderer.invoke(CHANNELS.status),
  login: () => ipcRenderer.invoke(CHANNELS.login),
  enrol: (code) => ipcRenderer.invoke(CHANNELS.enrol, code),
};

contextBridge.exposeInMainWorld('owner', api);
