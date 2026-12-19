'use client';

import { useEffect, useRef } from 'react';

export function HeroVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq.matches) {
      video.pause();
      return;
    }

    if (video.paused) {
      video.play().catch(() => {
        // Autoplay blocked by browser policy; muted + playsInline will still display poster/first frame
      });
    }
  }, []);

  return (
    <video
      ref={videoRef}
      autoPlay
      loop
      muted
      playsInline
      preload="auto"
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
    >
      <source src="/197435-904825206_medium.mp4" type="video/mp4" />
    </video>
  );
}
