import React from 'react';
import { CHARACTERS, characterFor } from '../../game/narrative/characters';

/**
 * Procedural faction emblems: inline 32x32 SVG paths, tinted with the
 * speaker's registry colour via `currentColor`. No image file, no icon font.
 *
 * Each mark is drawn to read at 30 px in the radio strip — chunky silhouettes,
 * one accent fill, and strokes that stay above a hairline at that size.
 */
const strokeProps = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};

function AnvilMark() {
  return (
    <>
      {/* Anvil silhouette with a printed circuit trace running through it. */}
      <path
        d="M5 10.5h16.5l4.5 2.5-4.5 2.5H18l1 5h6v3H7v-3h6l1-5H5Z"
        fill="currentColor"
        fillOpacity="0.16"
        {...strokeProps}
      />
      <path d="M1.5 18.5h7M23.5 18.5h7" {...strokeProps} />
      <circle cx="8" cy="18.5" r="1.4" fill="currentColor" />
      <circle cx="25" cy="18.5" r="1.4" fill="currentColor" />
      <path d="M25 18.5v3.5" {...strokeProps} />
    </>
  );
}

function EyeMark() {
  return (
    <>
      {/* Layered diamond iris inside sensor brackets. */}
      <path d="M16 4.5 26 16 16 27.5 6 16Z" {...strokeProps} />
      <path d="M16 9.5 21.5 16 16 22.5 10.5 16Z" fill="currentColor" fillOpacity="0.18" {...strokeProps} />
      <circle cx="16" cy="16" r="2.4" fill="currentColor" />
      <path d="M4 8.5 1.5 16 4 23.5M28 8.5 30.5 16 28 23.5" {...strokeProps} />
      <path d="M12 2.5v2.2M20 2.5v2.2M12 29.5v-2.2M20 29.5v-2.2" {...strokeProps} />
    </>
  );
}

function FalconMark() {
  return (
    <>
      {/* Three fractured, swept wing blades with a sharp leading edge. */}
      <path d="M28.5 5.5 17 12.5 14.5 9.5Z" fill="currentColor" fillOpacity="0.2" {...strokeProps} />
      <path d="M29.5 12.5 16 19 13 15.5Z" fill="currentColor" fillOpacity="0.2" {...strokeProps} />
      <path d="M29 19.5 15 25 11.5 21Z" fill="currentColor" fillOpacity="0.2" {...strokeProps} />
      <path d="M30.5 4.5 22.5 27.5" {...strokeProps} />
    </>
  );
}

function LaurelMark() {
  return (
    <>
      {/* Orbital station crest: three rings crowning three downward spears. */}
      <ellipse cx="16" cy="16" rx="13" ry="4.6" transform="rotate(-24 16 16)" {...strokeProps} />
      <ellipse cx="16" cy="16" rx="13" ry="4.6" transform="rotate(24 16 16)" {...strokeProps} />
      <circle cx="16" cy="16" r="9.5" opacity="0.5" {...strokeProps} />
      <path d="M10.5 15v11M16 16v12M21.5 15v11" {...strokeProps} />
      <path
        d="M8.4 24 10.5 27.8 12.6 24M13.9 25.5 16 29.3 18.1 25.5M19.4 24 21.5 27.8 23.6 24"
        fill="currentColor"
        fillOpacity="0.25"
        {...strokeProps}
      />
      <circle cx="16" cy="16" r="1.6" fill="currentColor" />
    </>
  );
}

function HexMark() {
  return (
    <>
      {/* Automated hazard polygon with an inner cell and a crossed core. */}
      <path d="M16 3 27 9.4v13.2L16 29 5 22.6V9.4Z" fill="currentColor" fillOpacity="0.12" {...strokeProps} />
      <path d="M16 8.2 22.8 12v8L16 23.8 9.2 20v-8Z" opacity="0.75" {...strokeProps} />
      <path d="M12 13.5 20 18.5M20 13.5 12 18.5" {...strokeProps} />
      <circle cx="16" cy="16" r="1.3" fill="currentColor" />
    </>
  );
}

const MARKS = {
  anvil: AnvilMark,
  eye: EyeMark,
  falcon: FalconMark,
  laurel: LaurelMark,
  hex: HexMark,
};

export default function CharacterEmblem({ id = null, character = null, size = 32, className = '' }) {
  const cast = character ?? characterFor(id) ?? CHARACTERS.AEGIS;
  const Mark = MARKS[cast.emblem] ?? MARKS.hex;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      style={{ color: cast.color }}
      aria-hidden="true"
      focusable="false"
      data-emblem={cast.emblem}
    >
      <Mark />
    </svg>
  );
}
