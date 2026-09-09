import React from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
  className?: string;
}

/**
 * Bespoke minimalist geometric logo designed with timeless architectural precision.
 * Intentionally avoids generic AI tropes (no magic sparkles, no cartoon brains, no neon gradients).
 * Instead uses an isometric faceted monolith with stark monochrome contrast.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({ 
  size = 'md', 
  showText = true,
  className = '' 
}) => {
  const sizeMap = {
    sm: { icon: 24, text: 'text-sm', sub: 'text-[9px]' },
    md: { icon: 32, text: 'text-base', sub: 'text-[10px]' },
    lg: { icon: 44, text: 'text-xl', sub: 'text-xs' },
  };

  const currentSize = sizeMap[size];

  return (
    <div className={`flex items-center gap-3 select-none ${className}`}>
      {/* Precision Geometric Monolith Emblem */}
      <div 
        className="relative flex items-center justify-center shrink-0 rounded-xl bg-black border border-zinc-700/80 shadow-inner group overflow-hidden"
        style={{ width: currentSize.icon + 10, height: currentSize.icon + 10 }}
      >
        {/* Subtle grid backdrop for architectural feel */}
        <div className="absolute inset-0 bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:6px_6px] opacity-40"></div>
        
        <svg
          width={currentSize.icon}
          height={currentSize.icon}
          viewBox="0 0 36 36"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="relative z-10 transition-transform duration-300 group-hover:scale-105"
        >
          {/* Isometric Monolith Geometry */}
          {/* Top Facet - Stark Pure White */}
          <path
            d="M18 3L30 10V11L18 17L6 11V10L18 3Z"
            fill="#FFFFFF"
            fillOpacity="0.98"
          />
          {/* Right Facet - Mid Carbon Tone */}
          <path
            d="M18 17L30 11V25L18 32V17Z"
            fill="#71717A"
          />
          {/* Left Facet - Dark Obsidian Tone */}
          <path
            d="M6 11L18 17V32L6 25V11Z"
            fill="#27272A"
          />
          {/* Core Precision Aperture Inset */}
          <path
            d="M18 9L24 12.5V19.5L18 23L12 19.5V12.5L18 9Z"
            stroke="#000000"
            strokeWidth="1.2"
            fill="#09090B"
          />
          {/* Central Monolith Pillar Core - Pure White Pin */}
          <circle cx="18" cy="16" r="2" fill="#FFFFFF" />
        </svg>

        {/* Subtle border highlight line */}
        <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/30 to-transparent"></div>
      </div>

      {showText && (
        <div className="flex flex-col justify-center">
          <div className="flex items-center gap-1.5">
            <span className={`font-semibold tracking-tight text-white ${currentSize.text} font-sans`}>
              GEMINI
            </span>
            <span className={`font-light tracking-widest text-zinc-400 ${currentSize.text}`}>
              ULTRA
            </span>
          </div>
          <span className={`font-mono font-medium tracking-widest text-zinc-400 uppercase ${currentSize.sub}`}>
            WORKSPACE • v2.5
          </span>
        </div>
      )}
    </div>
  );
};
