import React from 'react';
import Svg, { Circle, Ellipse, Path, G } from 'react-native-svg';

export interface OwlMascotProps {
  size?: number;
  variant?: 'default' | 'reading' | 'happy';
}

export function OwlMascot({ size = 28, variant = 'default' }: OwlMascotProps) {
  const numericSize = Number.isFinite(size) && size > 0 ? size : 28;
  return (
    <Svg width={numericSize} height={numericSize} viewBox="0 0 64 64" fill="none">
      {/* Subtle warm halo */}
      <Circle cx="32" cy="32" r="30" fill="#CF6D4D" fillOpacity="0.12" />

      {/* Ear tufts */}
      <Path d="M16 20 L22 10 L27 18 Z" fill="#B65739" />
      <Path d="M48 20 L42 10 L37 18 Z" fill="#B65739" />

      {/* Body */}
      <Ellipse cx="32" cy="37" rx="19" ry="20" fill="#CF6D4D" />

      {/* Belly */}
      <Ellipse cx="32" cy="42" rx="12.5" ry="12" fill="#FFFDF8" />
      <Path
        d="M25 38 Q32 42 39 38 M24 44 Q32 48 40 44"
        stroke="#EADEC7"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />

      {/* Wings */}
      <Path
        d="M13 33 C10 41, 13 49, 19 50 C18 43, 18 37, 17 32 Z"
        fill="#B65739"
      />
      <Path
        d="M51 33 C54 41, 51 49, 45 50 C46 43, 46 37, 47 32 Z"
        fill="#B65739"
      />

      {/* Eye circles */}
      <Circle cx="24" cy="26" r="8" fill="#FFFDF8" />
      <Circle cx="40" cy="26" r="8" fill="#FFFDF8" />
      <Circle cx="24" cy="26" r="7.2" stroke="#E8C46B" strokeWidth="1.5" fill="none" />
      <Circle cx="40" cy="26" r="7.2" stroke="#E8C46B" strokeWidth="1.5" fill="none" />

      {/* Pupils */}
      {variant === 'happy' ? (
        <G>
          <Path d="M20.5 26 Q24 22.5 27.5 26" stroke="#1F1C18" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <Path d="M36.5 26 Q40 22.5 43.5 26" stroke="#1F1C18" strokeWidth="2.4" strokeLinecap="round" fill="none" />
        </G>
      ) : (
        <G>
          <Circle cx="24.5" cy="26" r="3.4" fill="#1F1C18" />
          <Circle cx="40.5" cy="26" r="3.4" fill="#1F1C18" />
          <Circle cx="25.6" cy="24.6" r="1.2" fill="#FFFDF8" />
          <Circle cx="41.6" cy="24.6" r="1.2" fill="#FFFDF8" />
        </G>
      )}

      {/* Beak */}
      <Path d="M29.2 30.5 L34.8 30.5 L32 36 Z" fill="#E8C46B" />

      {/* Tiny book held at bottom when reading */}
      {variant === 'reading' ? (
        <G>
          <Path d="M20 48 L32 51 L44 48 L44 56 L32 59 L20 56 Z" fill="#FFFDF8" stroke="#1F1C18" strokeWidth="1.4" />
          <Path d="M32 51 L32 59" stroke="#CF6D4D" strokeWidth="1.4" />
        </G>
      ) : (
        <G>
          <Path d="M24 55.5 L27 58.5 M27 55.5 L24 58.5" stroke="#E8C46B" strokeWidth="2" strokeLinecap="round" />
          <Path d="M37 55.5 L40 58.5 M40 55.5 L37 58.5" stroke="#E8C46B" strokeWidth="2" strokeLinecap="round" />
        </G>
      )}
    </Svg>
  );
}
