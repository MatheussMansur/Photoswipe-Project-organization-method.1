import React, { useState, useEffect, useRef } from 'react';
import { motion, useMotionValue, useTransform, animate } from 'framer-motion';

const VIDEO_EXTS = ['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.wmv', '.3gp'];

function isVideoUrl(url: string): boolean {
  const lower = url.toLowerCase().split('?')[0]; // strip any query params
  return VIDEO_EXTS.some(ext => lower.endsWith(ext));
}

interface PhotoCardProps {
  photoUrl: string;
  onSwipeDone: (direction: 'left' | 'right') => void;
  index: number;
  exitDirection?: 'left' | 'right' | null;
}

export default function PhotoCard({ photoUrl, onSwipeDone, index, exitDirection }: PhotoCardProps) {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 200], [-15, 15]);
  const keepOpacity = useTransform(x, [50, 150], [0, 1]);
  const discardOpacity = useTransform(x, [-150, -50], [1, 0]);

  const [done, setDone] = useState(false);
  const [zoom, setZoom] = useState(1);
  const videoRef = useRef<HTMLVideoElement>(null);

  const isVideo = isVideoUrl(photoUrl);

  // Button-triggered swipe from parent
  useEffect(() => {
    if (exitDirection && !done) {
      setDone(true);
      const targetX = exitDirection === 'right' ? 1200 : -1200;
      animate(x, targetX, { duration: 0.32 });
      setTimeout(() => onSwipeDone(exitDirection), 320);
    }
  }, [exitDirection, done, onSwipeDone, x]);

  const handleDragEnd = (_: any, info: any) => {
    if (done) return;
    if (!isVideo && zoom > 1) return; // Prevent swiping when zoomed in (drag to pan instead)
    if (info.offset.x > 100) {
      setDone(true);
      animate(x, 1200, { duration: 0.32 });
      setTimeout(() => onSwipeDone('right'), 320);
    } else if (info.offset.x < -100) {
      setDone(true);
      animate(x, -1200, { duration: 0.32 });
      setTimeout(() => onSwipeDone('left'), 320);
    }
  };

  const handleDoubleClick = () => {
    if (isVideo) return; // Don't zoom videos — let controls work
    setZoom((prev) => (prev > 1 ? 1 : 2.5));
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (isVideo) return; // Let native video scrolling work
    e.stopPropagation();
    setZoom((prev) => Math.min(Math.max(1, prev - e.deltaY * 0.002), 5));
  };

  return (
    <motion.div
      className="photo-card-wrapper"
      style={{
        zIndex: 1000 - index,
        x: zoom === 1 ? x : 0,
        rotate: zoom === 1 ? rotate : 0,
        cursor: index === 0 ? 'grab' : 'default',
      }}
      drag={index === 0 && !done ? true : false}
      dragConstraints={
        !isVideo && zoom > 1
          ? { left: -500, right: 500, top: -500, bottom: 500 }
          : { left: 0, right: 0, top: 0, bottom: 0 }
      }
      onDragEnd={handleDragEnd}
      whileTap={index === 0 && !done ? { cursor: 'grabbing' } : undefined}
      onDoubleClick={handleDoubleClick}
      onWheel={handleWheel}
    >
      <div className="photo-card" style={{ overflow: 'hidden' }}>
        {isVideo ? (
          <video
            ref={videoRef}
            src={photoUrl}
            autoPlay
            loop
            muted={false}
            controls
            draggable={false}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              background: '#000',
              pointerEvents: index === 0 ? 'auto' : 'none',
            }}
          />
        ) : (
          <motion.img
            src={photoUrl}
            alt="Photo"
            draggable="false"
            animate={{ scale: zoom }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            style={{ originX: 0.5, originY: 0.5 }}
          />
        )}

        <div className="card-overlay" style={{ pointerEvents: 'none' }}>
          <motion.div className="overlay-badge badge-keep" style={{ opacity: keepOpacity }}>KEEP</motion.div>
          <motion.div className="overlay-badge badge-discard" style={{ opacity: discardOpacity }}>TRASH</motion.div>
        </div>
      </div>
    </motion.div>
  );
}
