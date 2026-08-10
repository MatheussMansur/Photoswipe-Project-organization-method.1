const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false, // Allow loading local file:// images from disk
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function getHistoryFile() {
  const userDataPath = app.getPath('userData');
  const historyFile = path.join(userDataPath, 'history.json');
  if (!fs.existsSync(historyFile)) {
    fs.writeFileSync(historyFile, JSON.stringify([], null, 2));
  }
  return historyFile;
}

function getProgressFile() {
  const userDataPath = app.getPath('userData');
  const progressFile = path.join(userDataPath, 'progress.json');
  if (!fs.existsSync(progressFile)) {
    fs.writeFileSync(progressFile, JSON.stringify({}, null, 2));
  }
  return progressFile;
}

function getStagingDir() {
  const stagingDir = path.join(app.getPath('userData'), '.staging-trash');
  if (!fs.existsSync(stagingDir)) {
    fs.mkdirSync(stagingDir, { recursive: true });
  }
  return stagingDir;
}

function emptyStagingTrash() {
  const stagingDir = getStagingDir();
  if (fs.existsSync(stagingDir)) {
    const files = fs.readdirSync(stagingDir);
    for (const file of files) {
      const fullPath = path.join(stagingDir, file);
      try {
        // Send to real Windows Recycle Bin synchronously before quit
        shell.trashItem(fullPath);
      } catch (e) {
        console.error('Failed to commit trash for:', fullPath, e.message);
      }
    }
  }
}

app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

app.whenReady().then(() => {
  getStagingDir(); // Ensure staging dir exists
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  emptyStagingTrash();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// IPC: Select Directories (multi-selection supported)
ipcMain.handle('dialog:selectDirectory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'multiSelections'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) return null;
  return result.filePaths;
});

// IPC: Select Zip Archives & Files (multi-selection supported)
ipcMain.handle('dialog:selectArchive', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Zip Archives & Media Files', extensions: ['zip', 'cbz', 'jpg', 'jpeg', 'png', 'webp', 'bmp', 'heic', 'gif', 'mp4', 'mov', 'avi', 'mkv'] }
    ]
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) return null;
  return result.filePaths;
});

// IPC: Get Photos — returns objects with { filePath, fileUrl } across single or multiple directories
ipcMain.handle('fs:getPhotos', async (event, rawDirPaths) => {
  const inputPaths = Array.isArray(rawDirPaths) ? rawDirPaths : [rawDirPaths];
  const photos = [];
  const allowedExts = [
    // Images
    '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.heic', '.gif', '.tiff', '.tif',
    // Videos
    '.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.wmv', '.3gp',
  ];
  const archiveExts = ['.zip', '.cbz'];

  function extractArchive(archivePath) {
    try {
      const archiveHash = crypto.createHash('md5').update(archivePath).digest('hex').substring(0, 10);
      const cacheDir = path.join(app.getPath('userData'), '.archive-cache', archiveHash);
      if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
        const zip = new AdmZip(archivePath);
        zip.extractAllTo(cacheDir, true);
        console.log(`[extractArchive] Extracted archive: "${archivePath}" -> "${cacheDir}"`);
      }
      return cacheDir;
    } catch (e) {
      console.error('[extractArchive] Error extracting:', archivePath, e.message);
      return null;
    }
  }

  const progressFile = getProgressFile();
  const progressData = JSON.parse(fs.readFileSync(progressFile, 'utf8'));

  for (const rawPath of inputPaths) {
    if (!rawPath) continue;
    const dirPath = path.normalize(rawPath);
    const processedSet = new Set((progressData[dirPath] || []).map(p => path.normalize(p)));

    function readDirRecursively(currentPath) {
      try {
        const files = fs.readdirSync(currentPath);
        for (const file of files) {
          const fullPath = path.join(currentPath, file);
          try {
            const stat = fs.statSync(fullPath);
            if (stat.isDirectory()) {
              readDirRecursively(fullPath);
            } else if (stat.isFile()) {
              const ext = path.extname(fullPath).toLowerCase();
              if (archiveExts.includes(ext)) {
                const extractedDir = extractArchive(fullPath);
                if (extractedDir) {
                  readDirRecursively(extractedDir);
                }
              } else if (allowedExts.includes(ext) && !processedSet.has(path.normalize(fullPath))) {
                const fileUrl = 'file:///' + fullPath.replace(/\\/g, '/');
                photos.push({ filePath: fullPath, fileUrl });
              }
            }
          } catch (e) {
            // skip unreadable files
          }
        }
      } catch (e) {
        console.error('Error reading directory:', currentPath, e.message);
      }
    }

    try {
      const stat = fs.statSync(dirPath);
      if (stat.isFile() && archiveExts.includes(path.extname(dirPath).toLowerCase())) {
        const extractedDir = extractArchive(dirPath);
        if (extractedDir) readDirRecursively(extractedDir);
      } else if (stat.isDirectory()) {
        readDirRecursively(dirPath);
      }
    } catch (e) {}
  }

  console.log(`[getPhotos] Found ${photos.length} total photos across ${inputPaths.length} path(s)`);
  return photos;
});

// Helper: Calculate MD5 hash for a file
function getFileHash(filePath) {
  return new Promise((resolve) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(filePath);
    stream.on('data', data => hash.update(data));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', () => resolve(null));
  });
}

// IPC: Find exact duplicates by file size and MD5 hash
ipcMain.handle('fs:findExactDuplicates', async (event, photoList) => {
  try {
    // Phase 1: Group by file size
    const sizeGroups = new Map();
    for (const photo of photoList) {
      try {
        const stat = fs.statSync(photo.filePath);
        const size = stat.size;
        if (!sizeGroups.has(size)) sizeGroups.set(size, []);
        sizeGroups.get(size).push({
          filePath: photo.filePath,
          fileUrl: photo.fileUrl,
          size,
          mtime: stat.mtimeMs,
        });
      } catch (e) {
        // file unreadable or removed
      }
    }

    // Filter out sizes with only 1 file
    const candidateFiles = [];
    for (const [size, files] of sizeGroups.entries()) {
      if (files.length > 1) {
        candidateFiles.push(...files);
      }
    }

    // Phase 2: Compute hash for candidate files
    const hashGroups = new Map();
    for (const file of candidateFiles) {
      const hash = await getFileHash(file.filePath);
      if (hash) {
        if (!hashGroups.has(hash)) hashGroups.set(hash, []);
        hashGroups.get(hash).push({ ...file, hash });
      }
    }

    // Filter to only groups with 2 or more files (exact duplicates)
    const duplicateGroups = [];
    for (const [hash, files] of hashGroups.entries()) {
      if (files.length > 1) {
        duplicateGroups.push(files);
      }
    }

    return duplicateGroups;
  } catch (err) {
    console.error('Error finding exact duplicates:', err);
    return [];
  }
});

// IPC: Get Stats (size, mtime) for a list of photos
ipcMain.handle('fs:getFileStats', async (event, filePaths) => {
  const result = {};
  for (const fp of filePaths) {
    try {
      const stat = fs.statSync(fp);
      result[fp] = { size: stat.size, mtime: stat.mtimeMs };
    } catch (e) {
      result[fp] = { size: 0, mtime: 0 };
    }
  }
  return result;
});

// IPC: Mark photo as processed (so it won't load again on restart)
ipcMain.handle('db:markProcessed', async (event, rawDirPath, rawFilePath) => {
  try {
    const dirPath = path.normalize(rawDirPath);
    const filePath = path.normalize(rawFilePath);
    const progressFile = getProgressFile();
    const progressData = JSON.parse(fs.readFileSync(progressFile, 'utf8'));
    if (!progressData[dirPath]) progressData[dirPath] = [];
    if (!progressData[dirPath].includes(filePath)) {
      progressData[dirPath].push(filePath);
      fs.writeFileSync(progressFile, JSON.stringify(progressData, null, 2));
      console.log(`[markProcessed] Saved: ${filePath}`);
    }
    return { success: true };
  } catch (err) {
    console.error('Failed to mark processed:', err);
    return { success: false };
  }
});

// IPC: Unmark processed (for Undo)
ipcMain.handle('db:unmarkProcessed', async (event, rawDirPath, rawFilePath) => {
  try {
    const dirPath = path.normalize(rawDirPath);
    const filePath = path.normalize(rawFilePath);
    const progressFile = getProgressFile();
    const progressData = JSON.parse(fs.readFileSync(progressFile, 'utf8'));
    if (progressData[dirPath]) {
      progressData[dirPath] = progressData[dirPath].filter(p => path.normalize(p) !== filePath);
      fs.writeFileSync(progressFile, JSON.stringify(progressData, null, 2));
    }
    return { success: true };
  } catch (err) {
    return { success: false };
  }
});

// IPC: Trash Photo — moves to a staging folder (allows Undo), commits on quit
ipcMain.handle('shell:trashPhoto', async (event, filePath) => {
  try {
    console.log('[trashPhoto] Staging:', filePath);
    if (!fs.existsSync(filePath)) {
      return { success: false, error: `File not found: ${filePath}` };
    }
    
    const stagingDir = getStagingDir();
    const fileName = path.basename(filePath);
    let stagedPath = path.join(stagingDir, fileName);
    
    let counter = 1;
    while (fs.existsSync(stagedPath)) {
      const ext = path.extname(fileName);
      const name = path.basename(fileName, ext);
      stagedPath = path.join(stagingDir, `${name} (${counter})${ext}`);
      counter++;
    }

    fs.copyFileSync(filePath, stagedPath);
    fs.unlinkSync(filePath);
    console.log('[trashPhoto] Staged at:', stagedPath);

    // Save to history
    const historyFile = getHistoryFile();
    const data = fs.readFileSync(historyFile, 'utf8');
    const history = JSON.parse(data);
    const id = Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    history.unshift({
      id,
      original_path: filePath,
      staged_path: stagedPath, // save where it is currently stored
      trashed_at: new Date().toISOString()
    });
    fs.writeFileSync(historyFile, JSON.stringify(history, null, 2));

    return { success: true, stagedPath, id };
  } catch (err) {
    console.error('[trashPhoto] Error:', err.message);
    return { success: false, error: err.message };
  }
});

// IPC: Undo Action - restores file from destPath back to originalPath
ipcMain.handle('fs:undoAction', async (event, destPath, originalPath, actionType, historyId) => {
  try {
    if (!fs.existsSync(destPath)) return { success: false, error: 'File to restore not found' };
    
    // Ensure parent directory of originalPath still exists
    const originalDir = path.dirname(originalPath);
    if (!fs.existsSync(originalDir)) {
      fs.mkdirSync(originalDir, { recursive: true });
    }

    // Move it back
    fs.copyFileSync(destPath, originalPath);
    fs.unlinkSync(destPath);
    
    // If it was a trash action, we must remove it from history so it doesn't show in log
    if (actionType === 'left' && historyId) {
      const historyFile = getHistoryFile();
      const data = fs.readFileSync(historyFile, 'utf8');
      const history = JSON.parse(data).filter(item => item.id !== historyId);
      fs.writeFileSync(historyFile, JSON.stringify(history, null, 2));
    }

    return { success: true };
  } catch (e) {
    console.error('[undoAction] Error:', e.message);
    return { success: false, error: e.message };
  }
});


// IPC: Keep Photo (Moves file if targetFolder provided)
ipcMain.handle('fs:keepPhoto', async (event, filePath, targetFolder) => {
  try {
    if (!targetFolder) return { success: true }; // no-op if no folder
    if (!fs.existsSync(filePath)) return { success: false, error: 'File not found' };
    
    const fileName = path.basename(filePath);
    let destPath = path.join(targetFolder, fileName);
    
    // Prevent overwrite by appending number if exists
    let counter = 1;
    while (fs.existsSync(destPath)) {
      const ext = path.extname(fileName);
      const name = path.basename(fileName, ext);
      destPath = path.join(targetFolder, `${name} (${counter})${ext}`);
      counter++;
    }

    // copy and delete original to support cross-drive moves securely
    fs.copyFileSync(filePath, destPath);
    fs.unlinkSync(filePath);
    return { success: true, newPath: destPath };
  } catch (err) {
    console.error('[keepPhoto] Error:', err.message);
    return { success: false, error: err.message };
  }
});

// IPC: Show item in folder
ipcMain.handle('shell:showItemInFolder', async (event, filePath) => {
  try {
    // Since the file is in the trash, showItemInFolder won't work on Windows.
    // Instead, we open the parent folder where the photo used to be.
    const parentDir = path.dirname(filePath);
    await shell.openPath(parentDir);
    return { success: true };
  } catch (err) {
    console.error('Error opening path:', err);
    return { success: false };
  }
});

// IPC: Get History
ipcMain.handle('db:getHistory', () => {
  try {
    const historyFile = getHistoryFile();
    const data = fs.readFileSync(historyFile, 'utf8');
    return JSON.parse(data);
  } catch (e) {
    return [];
  }
});

// IPC: Remove from history log (Restore button)
ipcMain.handle('db:restorePhoto', async (event, id) => {
  try {
    const historyFile = getHistoryFile();
    const data = fs.readFileSync(historyFile, 'utf8');
    const history = JSON.parse(data).filter(item => item.id !== id);
    fs.writeFileSync(historyFile, JSON.stringify(history, null, 2));
  } catch (e) {
    console.error('[restorePhoto] Error:', e.message);
  }
  return { success: true };
});
