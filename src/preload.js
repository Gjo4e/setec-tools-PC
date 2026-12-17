'use strict';
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('setec', Object.freeze({
  settings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: data => ipcRenderer.invoke('settings:save',data),
  sample: () => ipcRenderer.invoke('sample:get'),
  lookup: data => ipcRenderer.invoke('product:lookup',data),
  search: query => ipcRenderer.invoke('product:search',query),
  version:()=>ipcRenderer.invoke('app:version'),
  checkUpdate:()=>ipcRenderer.invoke('update:check'),
  installUpdate:()=>ipcRenderer.invoke('update:install'),
  onUpdate:callback=>ipcRenderer.on('update:status',(_e,data)=>callback(data)),
  openSite: url => ipcRenderer.invoke('external:open',url)
}));