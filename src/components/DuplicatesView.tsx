import { useState, useEffect } from 'react';
import { Copy, Trash2, CheckSquare, Square, Sparkles, RefreshCw, AlertCircle, MapPin, Check, ShieldCheck, HardDrive, FileImage, ArrowRightLeft } from 'lucide-react';
import { computePhotoDHash, groupSimilarPhotos, type ScannedPhoto } from '../utils/DuplicateScanner';

interface Photo {
  filePath: string;
  fileUrl: string;
}

interface DuplicatesViewProps {
  photos: Photo[];
  currentFolder?: string;
  onTrashPhoto: (filePath: string) => Promise<{ success: boolean; error?: string }>;
  onShowInFolder: (path: string) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatDate(ms?: number): string {
  if (!ms) return 'Unknown date';
  return new Date(ms).toLocaleString();
}

export default function DuplicatesView({ photos, onTrashPhoto, onShowInFolder }: DuplicatesViewProps) {
  const [activeTab, setActiveTab] = useState<'exact' | 'similar'>('exact');
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ current: 0, total: 0 });
  const [hasScanned, setHasScanned] = useState(false);

  const [exactGroups, setExactGroups] = useState<ScannedPhoto[][]>([]);
  const [similarGroups, setSimilarGroups] = useState<ScannedPhoto[][]>([]);
  
  // Set of filePaths marked for trashing
  const [selectedToTrash, setSelectedToTrash] = useState<Set<string>>(new Set());
  const [isTrashing, setIsTrashing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const runDuplicateScan = async () => {
    if (photos.length === 0) return;
    setIsScanning(true);
    setHasScanned(false);
    setStatusMsg('Running Level 1 (Exact Hash Match) scan...');
    setScanProgress({ current: 0, total: photos.length });

    try {
      // Level 1: Exact Bit-by-Bit Hash (MD5 / SHA-256)
      // @ts-ignore
      const rawExactGroups: ScannedPhoto[][] = await window.electronAPI.findExactDuplicates(photos);
      
      // Fetch dimensions & stats for exact duplicate files
      const allExactPaths = rawExactGroups.flat().map(p => p.filePath);
      // @ts-ignore
      const statsMap = await window.electronAPI.getFileStats(allExactPaths);

      const enrichedExactGroups: ScannedPhoto[][] = await Promise.all(
        rawExactGroups.map(async (group) => {
          return await Promise.all(
            group.map(async (photo) => {
              const stats = statsMap[photo.filePath] || {};
              const dim = await computePhotoDHash(photo.fileUrl);
              return {
                ...photo,
                size: stats.size || photo.size,
                mtime: stats.mtime || photo.mtime,
                width: dim.width,
                height: dim.height,
              };
            })
          );
        })
      );

      setExactGroups(enrichedExactGroups);

      // Level 2: Perceptual Visual Similarity (dHash)
      setStatusMsg('Running Level 2 (Perceptual Visual Hash) scan...');
      const scannedList: ScannedPhoto[] = [];
      // @ts-ignore
      const stats = await window.electronAPI.getFileStats(photos.map(p => p.filePath));

      for (let i = 0; i < photos.length; i++) {
        const photo = photos[i];
        setScanProgress({ current: i + 1, total: photos.length });
        const dimHash = await computePhotoDHash(photo.fileUrl);
        const fileStat = stats[photo.filePath] || {};

        scannedList.push({
          filePath: photo.filePath,
          fileUrl: photo.fileUrl,
          size: fileStat.size,
          mtime: fileStat.mtime,
          width: dimHash.width,
          height: dimHash.height,
          dHash: dimHash.dHash ?? undefined,
        });
      }

      // Group visually similar photos (Hamming distance <= 5)
      const rawSimilarGroups = groupSimilarPhotos(scannedList, 5);
      
      // Exclude exact matches from similar groups to avoid duplicate reporting
      const exactFileSet = new Set(allExactPaths);
      const filteredSimilar = rawSimilarGroups
        .map(group => group.filter(p => !exactFileSet.has(p.filePath)))
        .filter(group => group.length > 1);

      setSimilarGroups(filteredSimilar);

      setHasScanned(true);
      setStatusMsg('');
    } catch (err) {
      console.error('Failed to run duplicate scan:', err);
      setStatusMsg('Scan failed. Please try again.');
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    if (photos.length > 0 && !hasScanned && !isScanning) {
      runDuplicateScan();
    }
  }, [photos]);

  const activeGroups = activeTab === 'exact' ? exactGroups : similarGroups;

  // Stats Calculations
  const totalDuplicateGroups = activeGroups.length;
  const totalExtraCopies = activeGroups.reduce((acc, g) => acc + (g.length - 1), 0);
  const reclaimableBytes = activeGroups.reduce((acc, g) => {
    const sorted = [...g].sort((a, b) => (b.size || 0) - (a.size || 0));
    return acc + sorted.slice(1).reduce((s, p) => s + (p.size || 0), 0);
  }, 0);

  const toggleSelectPhoto = (filePath: string) => {
    setSelectedToTrash(prev => {
      const next = new Set(prev);
      if (next.has(filePath)) {
        next.delete(filePath);
      } else {
        next.add(filePath);
      }
      return next;
    });
  };

  // Smart Auto-Select Helper: Keep highest resolution/size in each group, mark others for trash
  const autoSelectLowerQuality = () => {
    const next = new Set<string>();
    activeGroups.forEach(group => {
      if (group.length <= 1) return;
      // Sort descending by resolution (w * h) then file size
      const sorted = [...group].sort((a, b) => {
        const resA = (a.width || 0) * (a.height || 0);
        const resB = (b.width || 0) * (b.height || 0);
        if (resA !== resB) return resB - resA;
        return (b.size || 0) - (a.size || 0);
      });
      // Best one is sorted[0]. Mark all remaining (sorted[1..]) for trash
      for (let i = 1; i < sorted.length; i++) {
        next.add(sorted[i].filePath);
      }
    });
    setSelectedToTrash(next);
  };

  // Quick Action for a single group: Trash all copies except the best one
  const trashGroupCopies = (group: ScannedPhoto[]) => {
    const sorted = [...group].sort((a, b) => {
      const resA = (a.width || 0) * (a.height || 0);
      const resB = (b.width || 0) * (b.height || 0);
      if (resA !== resB) return resB - resA;
      return (b.size || 0) - (a.size || 0);
    });
    
    setSelectedToTrash(prev => {
      const next = new Set(prev);
      for (let i = 1; i < sorted.length; i++) {
        next.add(sorted[i].filePath);
      }
      return next;
    });
  };

  const autoSelectAllExceptFirst = () => {
    const next = new Set<string>();
    activeGroups.forEach(group => {
      for (let i = 1; i < group.length; i++) {
        next.add(group[i].filePath);
      }
    });
    setSelectedToTrash(next);
  };

  const clearSelections = () => {
    setSelectedToTrash(new Set());
  };

  const handleTrashSelected = async () => {
    if (selectedToTrash.size === 0 || isTrashing) return;
    setIsTrashing(true);
    setStatusMsg(`Moving ${selectedToTrash.size} duplicate photo(s) to staging trash...`);

    const pathsToTrash = Array.from(selectedToTrash);
    let successCount = 0;

    for (const filePath of pathsToTrash) {
      const res = await onTrashPhoto(filePath);
      if (res.success) successCount++;
    }

    // Remove trashed photos from groups
    const trashedSet = new Set(pathsToTrash);
    setExactGroups(prev => prev.map(g => g.filter(p => !trashedSet.has(p.filePath))).filter(g => g.length > 1));
    setSimilarGroups(prev => prev.map(g => g.filter(p => !trashedSet.has(p.filePath))).filter(g => g.length > 1));
    setSelectedToTrash(new Set());
    
    setIsTrashing(false);
    setStatusMsg(`Successfully moved ${successCount} duplicate photo(s) to staging trash! Use "Undo" or check "History" to restore.`);
    setTimeout(() => setStatusMsg(''), 6000);
  };

  return (
    <div className="duplicates-view">
      <div className="duplicates-header">
        <div className="title-area">
          <h2>
            <Copy size={24} color="var(--accent)" /> Duplicate Comparison & Cleanup
          </h2>
          <p className="subtitle">
            Compare photo copies side-by-side, view file specs, and safely send duplicates to staging trash.
          </p>
        </div>

        <button 
          className="primary-btn scan-btn" 
          onClick={runDuplicateScan} 
          disabled={isScanning || photos.length === 0}
        >
          <RefreshCw size={16} className={isScanning ? 'spin' : ''} />
          {isScanning ? 'Scanning...' : 'Rescan Folder'}
        </button>
      </div>

      {/* Safety Notice Banner */}
      <div className="safety-notice-banner">
        <ShieldCheck size={18} color="#4CAF50" />
        <span>
          <strong>Staging Trash Protection Active:</strong> Deleted duplicates are moved to a temporary <code>.staging-trash</code> folder. You can safely restore any photo anytime from the <strong>History</strong> tab or by clicking <strong>Undo</strong>!
        </span>
      </div>

      {/* Summary Stats Badges */}
      {hasScanned && (
        <div className="duplicate-summary-grid">
          <div className="summary-card">
            <div className="summary-icon"><Copy size={20} color="var(--accent)" /></div>
            <div className="summary-info">
              <span className="value">{totalDuplicateGroups}</span>
              <span className="label">Duplicate Groups</span>
            </div>
          </div>

          <div className="summary-card">
            <div className="summary-icon"><FileImage size={20} color="#ffb74d" /></div>
            <div className="summary-info">
              <span className="value">{totalExtraCopies}</span>
              <span className="label">Redundant Copies</span>
            </div>
          </div>

          <div className="summary-card">
            <div className="summary-icon"><HardDrive size={20} color="#81c784" /></div>
            <div className="summary-info">
              <span className="value">{formatBytes(reclaimableBytes)}</span>
              <span className="label">Reclaimable Space</span>
            </div>
          </div>
        </div>
      )}

      {/* Progress & Status */}
      {isScanning && (
        <div className="scan-progress-card">
          <div className="progress-bar-bg">
            <div 
              className="progress-bar-fill" 
              style={{ width: `${(scanProgress.current / (scanProgress.total || 1)) * 100}%` }}
            />
          </div>
          <span className="progress-text">
            {statusMsg} ({scanProgress.current} / {scanProgress.total})
          </span>
        </div>
      )}

      {statusMsg && !isScanning && (
        <div className="status-banner">
          <AlertCircle size={16} />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Level 1 & Level 2 Tabs */}
      <div className="duplicates-tabs-bar">
        <div className="tabs-buttons">
          <button 
            className={`tab-btn ${activeTab === 'exact' ? 'active' : ''}`}
            onClick={() => setActiveTab('exact')}
          >
            <Copy size={16} />
            Level 1: Exact Matches ({exactGroups.length})
          </button>
          <button 
            className={`tab-btn ${activeTab === 'similar' ? 'active' : ''}`}
            onClick={() => setActiveTab('similar')}
          >
            <Sparkles size={16} />
            Level 2: Visual Matches ({similarGroups.length})
          </button>
        </div>

        {/* Auto Selection Actions */}
        {activeGroups.length > 0 && (
          <div className="auto-select-actions">
            <button className="secondary-btn" onClick={autoSelectLowerQuality} title="Keep highest resolution / file size in each group">
              <Sparkles size={14} /> Auto-Select Low Res Copies
            </button>
            <button className="secondary-btn" onClick={autoSelectAllExceptFirst} title="Keep 1st photo in each group">
              <CheckSquare size={14} /> Select All Extra Copies
            </button>
            {selectedToTrash.size > 0 && (
              <button className="secondary-btn text-only" onClick={clearSelections}>
                Clear ({selectedToTrash.size})
              </button>
            )}
            <button 
              className="primary-btn trash-btn" 
              onClick={handleTrashSelected} 
              disabled={selectedToTrash.size === 0 || isTrashing}
            >
              <Trash2 size={16} />
              Trash Selected ({selectedToTrash.size})
            </button>
          </div>
        )}
      </div>

      {/* Main Group Content */}
      <div className="groups-container">
        {hasScanned && activeGroups.length === 0 ? (
          <div className="empty-duplicates">
            <Check size={48} color="#4CAF50" />
            <h3>No {activeTab === 'exact' ? 'Exact Duplicate' : 'Visually Similar'} Photos Found</h3>
            <p>
              {activeTab === 'exact' 
                ? 'All loaded photos in this folder have unique binary hashes.' 
                : 'No re-saved or resized visual duplicates were detected.'}
            </p>
          </div>
        ) : (
          activeGroups.map((group, groupIdx) => {
            // Sort group photos so highest resolution / largest size comes first (Best candidate)
            const sortedGroup = [...group].sort((a, b) => {
              const resA = (a.width || 0) * (a.height || 0);
              const resB = (b.width || 0) * (b.height || 0);
              if (resA !== resB) return resB - resA;
              return (b.size || 0) - (a.size || 0);
            });

            return (
              <div key={groupIdx} className="duplicate-group-card">
                <div className="group-header">
                  <div className="group-header-left">
                    <span className="group-badge">
                      {activeTab === 'exact' ? '100% Bit-for-Bit Match' : 'Visual Similarity Match'}
                    </span>
                    <span className="group-count">Group #{groupIdx + 1} — {group.length} Photos</span>
                  </div>

                  <button 
                    className="secondary-btn group-action-btn" 
                    onClick={() => trashGroupCopies(group)}
                    title="Mark all copies in this group for trash except the best resolution one"
                  >
                    <ArrowRightLeft size={13} /> Select Group Copies
                  </button>
                </div>

                <div className="group-comparison-grid">
                  {sortedGroup.map((photo, itemIdx) => {
                    const isMarked = selectedToTrash.has(photo.filePath);
                    const filename = photo.filePath.split(/[/\\]/).pop() || photo.filePath;
                    const isBest = itemIdx === 0;

                    return (
                      <div 
                        key={photo.filePath} 
                        className={`duplicate-item-card ${isBest ? 'best-candidate' : ''} ${isMarked ? 'marked-trash' : ''}`}
                        onClick={() => toggleSelectPhoto(photo.filePath)}
                      >
                        <div className="card-top-tag">
                          {isBest ? (
                            <span className="tag-best">⭐ BEST QUALITY / ORIGINAL</span>
                          ) : (
                            <span className="tag-copy">📋 DUPLICATE COPY</span>
                          )}
                        </div>

                        <div className="card-media-wrapper">
                          <img src={photo.fileUrl} alt={filename} />
                          <div className={`selection-checkbox ${isMarked ? 'checked' : ''}`}>
                            {isMarked ? <CheckSquare size={20} color="#F44336" /> : <Square size={20} color="rgba(255,255,255,0.6)" />}
                          </div>
                          {isMarked && <div className="trash-badge-overlay">TRASH</div>}
                        </div>

                        <div className="card-info">
                          <span className="filename" title={photo.filePath}>{filename}</span>
                          
                          <div className="specs-list">
                            <div className="spec-row">
                              <span className="spec-label">Dimensions:</span>
                              <span className="spec-val">
                                {photo.width && photo.height ? `${photo.width} × ${photo.height}` : 'Unknown'}
                              </span>
                            </div>
                            <div className="spec-row">
                              <span className="spec-label">File Size:</span>
                              <span className="spec-val">{formatBytes(photo.size)}</span>
                            </div>
                            <div className="spec-row">
                              <span className="spec-label">Modified:</span>
                              <span className="spec-val">{formatDate(photo.mtime)}</span>
                            </div>
                          </div>

                          <button 
                            className="location-btn" 
                            onClick={(e) => {
                              e.stopPropagation();
                              onShowInFolder(photo.filePath);
                            }}
                          >
                            <MapPin size={12} /> Open Location
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
