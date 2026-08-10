export interface ScannedPhoto {
  filePath: string;
  fileUrl: string;
  size?: number;
  mtime?: number;
  width?: number;
  height?: number;
  dHash?: bigint;
  dHashHex?: string;
  isVideo?: boolean;
}

const VIDEO_EXTS = ['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.wmv', '.3gp'];

function isVideo(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return VIDEO_EXTS.some(ext => lower.endsWith(ext));
}

/**
 * Computes dHash (Difference Hash) 64-bit fingerprint for an image via HTML5 Canvas.
 * Also captures image natural width and height.
 */
export async function computePhotoDHash(photoUrl: string): Promise<{ dHash: bigint | null; width: number; height: number }> {
  return new Promise((resolve) => {
    if (isVideo(photoUrl)) {
      // For videos, we skip canvas dHash and return dimensions if possible
      resolve({ dHash: null, width: 0, height: 0 });
      return;
    }

    const img = new Image();
    img.crossOrigin = 'Anonymous';
    
    img.onload = () => {
      try {
        const width = img.naturalWidth || 0;
        const height = img.naturalHeight || 0;

        const canvas = document.createElement('canvas');
        canvas.width = 9;
        canvas.height = 8;
        const ctx = canvas.getContext('2d');
        
        if (!ctx) {
          resolve({ dHash: null, width, height });
          return;
        }

        ctx.drawImage(img, 0, 0, 9, 8);
        const imageData = ctx.getImageData(0, 0, 9, 8).data;
        
        // Convert to grayscale values
        const grays = new Float32Array(72);
        for (let i = 0; i < 72; i++) {
          const r = imageData[i * 4];
          const g = imageData[i * 4 + 1];
          const b = imageData[i * 4 + 2];
          grays[i] = 0.299 * r + 0.587 * g + 0.114 * b;
        }

        // Build 64-bit binary hash
        let hashBits = '';
        for (let row = 0; row < 8; row++) {
          for (let col = 0; col < 8; col++) {
            const left = grays[row * 9 + col];
            const right = grays[row * 9 + col + 1];
            hashBits += left > right ? '1' : '0';
          }
        }

        const dHash = BigInt('0b' + hashBits);
        resolve({ dHash, width, height });
      } catch (e) {
        resolve({ dHash: null, width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
      }
    };

    img.onerror = () => {
      resolve({ dHash: null, width: 0, height: 0 });
    };

    img.src = photoUrl;
  });
}

/**
 * Computes Hamming distance (number of differing bits) between two 64-bit dHashes.
 */
export function computeHammingDistance(h1: bigint, h2: bigint): number {
  let x = h1 ^ h2;
  let distance = 0;
  while (x > 0n) {
    distance += Number(x & 1n);
    x >>= 1n;
  }
  return distance;
}

/**
 * Groups scanned photos by visual similarity using dHash Hamming distance.
 * @param photos List of scanned photos with dHashes
 * @param threshold Max bit difference (default 5 bits out of 64)
 */
export function groupSimilarPhotos(photos: ScannedPhoto[], threshold = 5): ScannedPhoto[][] {
  const validPhotos = photos.filter(p => p.dHash !== undefined && p.dHash !== null);
  const visited = new Set<string>();
  const groups: ScannedPhoto[][] = [];

  for (let i = 0; i < validPhotos.length; i++) {
    const current = validPhotos[i];
    if (visited.has(current.filePath)) continue;

    const group: ScannedPhoto[] = [current];

    for (let j = i + 1; j < validPhotos.length; j++) {
      const candidate = validPhotos[j];
      if (visited.has(candidate.filePath)) continue;

      if (current.dHash !== undefined && current.dHash !== null && 
          candidate.dHash !== undefined && candidate.dHash !== null) {
        const dist = computeHammingDistance(current.dHash, candidate.dHash);
        if (dist <= threshold) {
          group.push(candidate);
          visited.add(candidate.filePath);
        }
      }
    }

    if (group.length > 1) {
      visited.add(current.filePath);
      groups.push(group);
    }
  }

  return groups;
}
