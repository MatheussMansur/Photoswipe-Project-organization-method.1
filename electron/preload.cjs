const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  selectDirectory: () => ipcRenderer.invoke('dialog:selectDirectory'),
  getPhotos: (dirPath) => ipcRenderer.invoke('fs:getPhotos', dirPath),
  trashPhoto: (filePath) => ipcRenderer.invoke('shell:trashPhoto', filePath),
  keepPhoto: (filePath, targetFolder) => ipcRenderer.invoke('fs:keepPhoto', filePath, targetFolder),
  getHistory: () => ipcRenderer.invoke('db:getHistory'),
  restorePhoto: (id, originalPath) => ipcRenderer.invoke('db:restorePhoto', id, originalPath),
  showItemInFolder: (path) => ipcRenderer.invoke('shell:showItemInFolder', path),
  undoAction: (destPath, originalPath, actionType, historyId) => ipcRenderer.invoke('fs:undoAction', destPath, originalPath, actionType, historyId),
  markProcessed: (dirPath, filePath) => ipcRenderer.invoke('db:markProcessed', dirPath, filePath),
  unmarkProcessed: (dirPath, filePath) => ipcRenderer.invoke('db:unmarkProcessed', dirPath, filePath),
  findExactDuplicates: (photoList) => ipcRenderer.invoke('fs:findExactDuplicates', photoList),
  getFileStats: (filePaths) => ipcRenderer.invoke('fs:getFileStats', filePaths),
  selectArchive: () => ipcRenderer.invoke('dialog:selectArchive')
});
