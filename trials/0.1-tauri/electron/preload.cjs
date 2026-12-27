const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronHost", {
  benchConfig: () => ipcRenderer.invoke("config"),
  mark: (name) => ipcRenderer.invoke("mark", name),
  finish: (result) => ipcRenderer.invoke("finish", result),
});
