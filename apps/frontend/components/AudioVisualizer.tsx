'use client';

import React from 'react';

interface AudioVisualizerProps {
  isPlaying: boolean;
}

const BARS = [45, 75, 100, 55, 85, 95, 65, 90, 50, 75, 100, 60];

export const AudioVisualizer: React.FC<AudioVisualizerProps> = React.memo(({ isPlaying }) => {
  return (
    <div
      className="flex h-8 items-end gap-1 px-2 [contain:layout_style_paint]"
      aria-hidden="true"
    >
      {BARS.map((heightPct, i) => (
        <div
          key={i}
          className={`w-1.5 origin-bottom rounded-full bg-party-accent transition-opacity duration-200 ${
            isPlaying ? 'motion-safe:animate-equalizer' : 'opacity-40'
          }`}
          style={{
            height: `${heightPct}%`,
            transform: isPlaying ? undefined : 'scaleY(0.15)',
            animationDelay: isPlaying ? `${(i % 5) * 0.15}s` : undefined,
          }}
        />
      ))}
    </div>
  );
});

AudioVisualizer.displayName = 'AudioVisualizer';
