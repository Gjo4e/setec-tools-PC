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
  aiConfigured:()=>ipcRenderer.invoke('ai:configured'),
  aiSave:key=>ipcRenderer.invoke('ai:save',key),
  aiRun:(mode,products)=>ipcRenderer.invoke('ai:run',mode,products),
  priceCentral:key=>ipcRenderer.invoke('prices:central',key),
  priceBatch:offset=>ipcRenderer.invoke('prices:batch',offset),
  catalogHome:()=>ipcRenderer.invoke('catalog:home'),
  catalogCategories:()=>ipcRenderer.invoke('catalog:categories'),
  catalogProducts:url=>ipcRenderer.invoke('catalog:products',url),
  openSite: url => ipcRenderer.invoke('external:open',url)
}));