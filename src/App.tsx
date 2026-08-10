import { useState, useEffect, useRef } from 'react';
import { Image as ImageIcon, History, X, Heart, FolderOpen, ChevronRight, AlertCircle, Settings as SettingsIcon, MapPin, SkipForward, SkipBack, Copy, Archive } from 'lucide-react';
import PhotoCard from './components/PhotoCard';
import DuplicatesView from './components/DuplicatesView';
import { AnimatePresence } from 'framer-motion';

interface Photo {
  filePath: string; // raw OS path — used for trashing
  fileUrl: string;  // file:// URL — used for <img src>
}

interface ActionState {
  photo: Photo;
  direction: 'left' | 'right';
  historyId?: string;
  destPath: string;
}

export default function App() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentView, setCurrentView] = useState<'home' | 'history' | 'duplicates' | 'settings'>('home');
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [currentFolder, setCurrentFolder] = useState<string>(() => localStorage.getItem('lastFolder') || '');
  
  // Ref to always have latest currentFolder in async callbacks (avoids stale closure)
  const currentFolderRef = useRef(currentFolder);

  // Folder where "Kept" photos go
  const [keepFolder, setKeepFolder] = useState<string>(() => localStorage.getItem('keepFolder') || '');
  
  const [pendingSwipe, setPendingSwipe] = useState<'left' | 'right' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');
  const [lastAction, setLastAction] = useState<ActionState | null>(null);

  // Keep ref in sync with state
  useEffect(() => {
    currentFolderRef.current = currentFolder;
    if (currentFolder) localStorage.setItem('lastFolder', currentFolder);
  }, [currentFolder]);

  // Auto-resume last session on startup
  useEffect(() => {
    const lastFolderRaw = localStorage.getItem('lastFolder');
    // @ts-ignore
    if (lastFolderRaw && window.electronAPI) {
      let lastFolders: string | string[] = lastFolderRaw;
      try {
        lastFolders = JSON.parse(lastFolderRaw);
      } catch (e) {}
      loadFolder(lastFolders);
    }
  }, []);

  const loadFolder = async (dirPaths: string | string[]) => {
    const inputPaths = Array.isArray(dirPaths) ? dirPaths : [dirPaths];
    // @ts-ignore
    const files: Photo[] = await window.electronAPI.getPhotos(inputPaths);
    setPhotos(files);
    setCurrentIndex(0);

    const folderDisplay = inputPaths.length === 1 
      ? inputPaths[0] 
      : `${inputPaths.length} Locations Loaded (${inputPaths.map(p => p.split(/[/\\]/).pop() || p).join(', ')})`;

    setCurrentFolder(folderDisplay);
    currentFolderRef.current = inputPaths[0] || '';
    localStorage.setItem('lastFolder', JSON.stringify(inputPaths));

    setCurrentView('home');
    setPendingSwipe(null);
    setErrorMsg('');
    if (files.length > 0) {
      setSuccessMsg(`Loaded ${files.length} photos from ${inputPaths.length} location(s).`);
      setTimeout(() => setSuccessMsg(''), 4000);
    }
    setLastAction(null);
  };

  const selectDirectory = async () => {
    // @ts-ignore
    if (!window.electronAPI) return;
    // @ts-ignore
    const res = await window.electronAPI.selectDirectory();
    if (res) {
      const selected = Array.isArray(res) ? res : [res];
      await loadFolder(selected);
    }
  };

  const selectArchive = async () => {
    // @ts-ignore
    if (!window.electronAPI) return;
    // @ts-ignore
    const res = await window.electronAPI.selectArchive();
    if (res) {
      const selected = Array.isArray(res) ? res : [res];
      await loadFolder(selected);
    }
  };

  const selectKeepFolder = async () => {
    // @ts-ignore
    if (!window.electronAPI) return;
    // @ts-ignore
    const dirPath = await window.electronAPI.selectDirectory();
    if (dirPath) {
      setKeepFolder(dirPath);
      localStorage.setItem('keepFolder', dirPath);
      setSuccessMsg(`Keep folder set to: ${dirPath}`);
      setTimeout(() => setSuccessMsg(''), 3000);
    }
  };

  const loadHistory = async () => {
    // @ts-ignore
    if (!window.electronAPI) return;
    // @ts-ignore
    const h = await window.electronAPI.getHistory();
    setHistoryItems(h);
  };

  useEffect(() => {
    if (currentView === 'history') loadHistory();
  }, [currentView]);

  // Called by PhotoCard once its exit animation finishes
  const handleSwipeDone = async (direction: 'left' | 'right') => {
    const photo = photos[currentIndex];
    let actionState: ActionState | null = null;

    if (direction === 'left') {
      // Trash
      // @ts-ignore
      const result = await window.electronAPI.trashPhoto(photo.filePath);
      if (!result.success) {
        setErrorMsg(`Failed to trash: ${result.error}`);
      } else {
        actionState = { photo, direction, historyId: result.id, destPath: result.stagedPath };
      }
    } else if (direction === 'right') {
      // Keep
      if (keepFolder) {
        // @ts-ignore
        const result = await window.electronAPI.keepPhoto(photo.filePath, keepFolder);
        if (!result.success) {
          setErrorMsg(`Failed to move photo: ${result.error}`);
        } else {
          actionState = { photo, direction, destPath: result.newPath };
        }
      } else {
        // Did not keep (no folder set), so it didn't move. We can't undo a no-op, but we still mark it as seen!
        actionState = { photo, direction, destPath: '' };
      }
    }
    
    // Use ref to avoid stale closure — always has the current folder
    // @ts-ignore
    await window.electronAPI.markProcessed(currentFolderRef.current, photo.filePath);
    
    if (actionState) {
      setLastAction(actionState);
    }
    setPendingSwipe(null);
    setCurrentIndex((prev) => prev + 1);
  };

  const handleTrashPhotoDirectly = async (filePath: string) => {
    // @ts-ignore
    const result = await window.electronAPI.trashPhoto(filePath);
    if (!result.success) {
      setErrorMsg(`Failed to trash: ${result.error}`);
      return { success: false, error: result.error };
    } else {
      const photo = photos.find(p => p.filePath === filePath) || { filePath, fileUrl: 'file:///' + filePath.replace(/\\/g, '/') };
      const actionState: ActionState = { photo, direction: 'left', historyId: result.id, destPath: result.stagedPath };
      // @ts-ignore
      await window.electronAPI.markProcessed(currentFolderRef.current, filePath);
      setLastAction(actionState);
      setPhotos(prev => prev.filter(p => p.filePath !== filePath));
      return { success: true };
    }
  };

  const triggerKeep = async () => {
    if (currentIndex >= photos.length || pendingSwipe) return;
    
    if (!keepFolder) {
      // @ts-ignore
      const dirPath = await window.electronAPI.selectDirectory();
      if (dirPath) {
        setKeepFolder(dirPath);
        localStorage.setItem('keepFolder', dirPath);
        setPendingSwipe('right');
      }
    } else {
      setPendingSwipe('right');
    }
  };

  const triggerTrash = () => {
    if (currentIndex < photos.length && !pendingSwipe) setPendingSwipe('left');
  };

  // Browse forward without making any decision
  const skipNext = () => {
    if (pendingSwipe) return;
    setCurrentIndex(prev => Math.min(prev + 1, photos.length - 1));
    setLastAction(null);
  };

  // Browse backward without making any decision
  const skipPrev = () => {
    if (pendingSwipe) return;
    setCurrentIndex(prev => Math.max(prev - 1, 0));
    setLastAction(null);
  };

  // Press-and-hold acceleration refs
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStartTime = useRef<number>(0);

  const stopHold = () => {
    if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; }
    if (holdInterval.current) { clearInterval(holdInterval.current); holdInterval.current = null; }
  };

  const startHold = (action: () => void) => {
    action(); // fire immediately on press
    holdStartTime.current = Date.now();
    // After 400ms, start repeating
    holdTimer.current = setTimeout(() => {
      // Initial repeat every 150ms
      holdInterval.current = setInterval(() => {
        const elapsed = Date.now() - holdStartTime.current;
        // Speed tiers: 0-1s → every 150ms, 1-2s → every 80ms, 2s+ → every 30ms
        const speed = elapsed < 1000 ? 150 : elapsed < 2000 ? 80 : 30;
        action();
        // Dynamically adjust speed by resetting interval
        if (holdInterval.current) {
          clearInterval(holdInterval.current);
          holdInterval.current = setInterval(() => action(), speed);
        }
      }, 150);
    }, 400);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ignore if typing in an input
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (currentView !== 'home' || photos.length === 0) return;
      if (e.key === 'ArrowLeft')  { e.preventDefault(); triggerTrash(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); triggerKeep(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); triggerTrash(); }
      if (e.key === 'Enter' || e.key === 's') { e.preventDefault(); triggerKeep(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentView, photos.length, currentIndex, pendingSwipe, keepFolder]);

  const handleUndo = async () => {
    if (!lastAction) return;
    
    let result = { success: true, error: '' };
    
    // Only undo filesystem operation if destPath exists (meaning it was moved)
    if (lastAction.destPath) {
      // @ts-ignore
      result = await window.electronAPI.undoAction(
        lastAction.destPath, 
        lastAction.photo.filePath, 
        lastAction.direction, 
        lastAction.historyId
      );
    }

    if (result.success) {
      // @ts-ignore
      await window.electronAPI.unmarkProcessed(currentFolder, lastAction.photo.filePath);
      setLastAction(null);
      setCurrentIndex((prev) => prev - 1); // Bring the card back!
    } else {
      setErrorMsg(`Failed to undo: ${result.error}`);
    }
  };

  const handleRestore = async (id: any) => {
    // @ts-ignore
    await window.electronAPI.restorePhoto(id);
    loadHistory();
  };

  const handleShowInFolder = (path: string) => {
    // @ts-ignore
    if (window.electronAPI) window.electronAPI.showItemInFolder(path);
  };

  return (
    <div className="app-container">
      <nav className="navbar">
        <h1 className="logo">
          <ImageIcon className="icon" /> PhotoSwipe
        </h1>
        <div className="nav-links">
          <button className={currentView === 'home' ? 'active' : ''} onClick={() => setCurrentView('home')}>
            Home
          </button>
          <button className={currentView === 'duplicates' ? 'active' : ''} onClick={() => setCurrentView('duplicates')}>
            <Copy className="icon-sm" /> Duplicates
          </button>
          <button className={currentView === 'history' ? 'active' : ''} onClick={() => setCurrentView('history')}>
            <History className="icon-sm" /> History
          </button>
          <button className={currentView === 'settings' ? 'active' : ''} onClick={() => setCurrentView('settings')}>
            <SettingsIcon className="icon-sm" /> Settings
          </button>
          <button className="change-folder-btn" onClick={selectDirectory}>
            <FolderOpen className="icon-sm" /> Load Folder
          </button>
          <button className="change-folder-btn" onClick={selectArchive} title="Select .zip or .cbz archives directly">
            <Archive className="icon-sm" /> Load Zip / Archive
          </button>
        </div>
      </nav>

      {currentFolder && currentView === 'home' && (
        <div className="folder-bar">
          <FolderOpen size={14} />
          <span className="folder-path" title={currentFolder}>{currentFolder}</span>
          {photos.length > 0 && (
            <span className="folder-progress">
              <ChevronRight size={14} />
              {currentIndex < photos.length
                ? `Photo ${currentIndex + 1} of ${photos.length}`
                : 'All done ✓'}
            </span>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="error-bar">
          <AlertCircle size={16} />
          {errorMsg}
          <button onClick={() => setErrorMsg('')} className="error-close">✕</button>
        </div>
      )}
      
      {successMsg && (
        <div className="error-bar" style={{ backgroundColor: 'rgba(76, 175, 80, 0.15)', borderColor: 'rgba(76, 175, 80, 0.3)', color: '#4CAF50' }}>
          <AlertCircle size={16} />
          {successMsg}
          <button onClick={() => setSuccessMsg('')} className="error-close" style={{ color: '#4CAF50' }}>✕</button>
        </div>
      )}

      <main className="main-content">
        {currentView === 'home' && (
          <div className="home-view">
            {photos.length === 0 ? (
              <div className="empty-state">
                <h2>No photos loaded</h2>
                <p>Select a folder to start swiping and organizing your photos.</p>
                <button className="primary-btn" onClick={selectDirectory}>
                  <FolderOpen size={18} style={{ marginRight: '0.5rem' }} />
                  Select Source Folder
                </button>
              </div>
            ) : currentIndex >= photos.length ? (
              <div className="empty-state">
                <h2>All done! 🎉</h2>
                <p>You have reviewed all {photos.length} photos in this folder.</p>
                <button className="primary-btn" onClick={selectDirectory}>Select Another Folder</button>
              </div>
            ) : (
              <div className="swipe-container">
                <AnimatePresence>
                  {photos.slice(currentIndex, currentIndex + 3).map((photo, idx) => (
                    <PhotoCard
                      key={photo.filePath}
                      photoUrl={photo.fileUrl}
                      index={idx}
                      onSwipeDone={handleSwipeDone}
                      exitDirection={idx === 0 ? pendingSwipe : null}
                    />
                  )).reverse()}
                </AnimatePresence>

                <div className="action-buttons">
                  {/* Previous nav — hold to fast scroll */}
                  <button
                    className="action-btn nav-btn"
                    onMouseDown={() => startHold(skipPrev)}
                    onMouseUp={stopHold}
                    onMouseLeave={stopHold}
                    disabled={currentIndex === 0 || !!pendingSwipe}
                    title="Previous photo (hold to fast scroll)"
                  >
                    <SkipBack size={22} />
                  </button>

                  <button
                    className="action-btn discard"
                    onClick={triggerTrash}
                    disabled={!!pendingSwipe}
                    title="Trash (Delete key)"
                  >
                    <X size={32} />
                  </button>
                  <button
                    className="action-btn keep"
                    onClick={triggerKeep}
                    disabled={!!pendingSwipe}
                    title="Keep / Move (Enter or S key)"
                  >
                    <Heart size={32} />
                  </button>

                  {/* Next nav — hold to fast scroll */}
                  <button
                    className="action-btn nav-btn"
                    onMouseDown={() => startHold(skipNext)}
                    onMouseUp={stopHold}
                    onMouseLeave={stopHold}
                    disabled={currentIndex >= photos.length - 1 || !!pendingSwipe}
                    title="Next photo (hold to fast scroll)"
                  >
                    <SkipForward size={22} />
                  </button>
                </div>
              </div>
            )}
            
            {lastAction && currentView === 'home' && (
              <button 
                className="undo-btn" 
                onClick={handleUndo}
                title="Undo last action"
              >
                Undo {lastAction.direction === 'left' ? 'Trash' : 'Keep'}
              </button>
            )}
            
            {/* Keyboard hint */}
            {photos.length > 0 && currentIndex < photos.length && (
              <div style={{ position: 'absolute', bottom: '1rem', color: 'rgba(255,255,255,0.25)', fontSize: '0.72rem', pointerEvents: 'none', display: 'flex', gap: '1rem' }}>
                <span>← = trash</span>
                <span>→ = keep</span>
                <span>Delete = trash</span>
                <span>Enter = keep</span>
                <span>Photos &amp; Videos supported</span>
              </div>
            )}
          </div>
        )}

        {currentView === 'history' && (
          <div className="history-view">
            <h2>Trash History</h2>
            <div className="history-list">
              {historyItems.map((item) => (
                <div key={item.id} className="history-item">
                  <span className="history-path" title={item.original_path}>{item.original_path}</span>
                  <div className="history-actions">
                    <span className="history-date">{new Date(item.trashed_at).toLocaleString()}</span>
                    <button
                      className="primary-btn"
                      style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.3rem', background: 'rgba(255,255,255,0.1)' }}
                      onClick={() => handleShowInFolder(item.original_path)}
                      title="Open in File Explorer"
                    >
                      <MapPin size={14} /> Open Location
                    </button>
                    <button
                      className="primary-btn"
                      style={{ padding: '0.4rem 1rem', fontSize: '0.8rem' }}
                      onClick={() => handleRestore(item.id)}
                    >
                      Remove from log
                    </button>
                  </div>
                </div>
              ))}
              {historyItems.length === 0 && (
                <p className="history-empty">No history yet. Trash some photos first!</p>
              )}
            </div>
          </div>
        )}
        
        {currentView === 'duplicates' && (
          <DuplicatesView
            photos={photos}
            currentFolder={currentFolder}
            onTrashPhoto={handleTrashPhotoDirectly}
            onShowInFolder={handleShowInFolder}
          />
        )}

        {currentView === 'settings' && (
          <div className="history-view">
            <h2>Settings</h2>
            
            <div style={{ background: 'var(--bg-card)', padding: '2rem', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.05)', marginTop: '1rem' }}>
              <h3 style={{ marginBottom: '1rem', fontSize: '1.1rem' }}>Allocation Folder</h3>
              <p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem', fontSize: '0.9rem', lineHeight: '1.5' }}>
                When you click "Keep" (Heart) or swipe right, photos will be automatically moved to this folder instead of just being ignored.
              </p>
              
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: 'rgba(0,0,0,0.2)', padding: '1rem', borderRadius: '8px' }}>
                <FolderOpen size={20} color="var(--accent)" />
                <span style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.9rem', wordBreak: 'break-all' }}>
                  {keepFolder || 'No allocation folder set. Photos will remain in their original location.'}
                </span>
                <button className="primary-btn" onClick={selectKeepFolder}>
                  {keepFolder ? 'Change Folder' : 'Set Folder'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
