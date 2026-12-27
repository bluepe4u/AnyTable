'use strict';

// Tycoon's board as drawings: for the flat board and the windows of the game (mono.js), and for the
// stream picture (../live/tycoon.js).

// Grid position of square i on an 11×11 board, GO in the bottom-right corner.
function gridPos(i) {
  if (i === 0) return [11, 11, 'corner'];
  if (i < 10) return [11, 11 - i, 'bottom'];
  if (i === 10) return [11, 1, 'corner'];
  if (i < 20) return [21 - i, 1, 'left'];
  if (i === 20) return [1, 1, 'corner'];
  if (i < 30) return [1, i - 19, 'top'];
  if (i === 30) return [1, 11, 'corner'];
  return [i - 29, 11, 'right'];
}

// Full-colour drawings for the special squares, in the spirit of the classic board.
const ART = {
  // Rumours: a speech bubble
  chance: `<svg class="art art-chance" viewBox="0 0 48 44" aria-hidden="true">
    <path d="M9 4h30a6 6 0 0 1 6 6v15a6 6 0 0 1-6 6H24L13 41V31H9a6 6 0 0 1-6-6V10a6 6 0 0 1 6-6z" fill="#f97316" stroke="#7c2d12" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="14" cy="17.5" r="3.2" fill="#fff8ea"/><circle cx="24" cy="17.5" r="3.2" fill="#fff8ea"/><circle cx="34" cy="17.5" r="3.2" fill="#fff8ea"/></svg>`,
  // Post: a letterbox with a letter in it
  chest: `<svg class="art art-chest" viewBox="0 0 48 44" aria-hidden="true">
    <rect x="20" y="28" width="8" height="14" fill="#7c5a3a" stroke="#0b1d4a" stroke-width="2"/>
    <path d="M4 30V17A11 11 0 0 1 15 6h18a11 11 0 0 1 11 11v13z" fill="#3d6bff" stroke="#0b1d4a" stroke-width="2" stroke-linejoin="round"/>
    <path d="M4 30V17a11 11 0 0 1 22 0v13z" fill="#2447c9" stroke="#0b1d4a" stroke-width="2" stroke-linejoin="round"/>
    <path d="M8 16h14v9H8z" fill="#fff8ea" stroke="#0b1d4a" stroke-width="1.5"/><path d="M8 16l7 5 7-5" fill="none" stroke="#0b1d4a" stroke-width="1.5"/>
    <path d="M35 17V5h7v5h-5" fill="#f2402b" stroke="#7f1d1d" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  // the Town Fair: a striped tent
  tent: `<svg class="art art-tent" viewBox="0 0 60 46" aria-hidden="true">
    <path d="M9 22h42l3 21H6z" fill="#fff8ea" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M17 22h7l-1 21h-8zM36 22h7l2 21h-8z" fill="#ff7db3"/>
    <path d="M24 43q0-13 6-17 6 4 6 17z" fill="#1b1530"/>
    <path d="M30 7L4 23q3 5 7 1 3 5 7 0 3 5 6 0 3 5 6 0 3 5 6 0 3 5 6 0 4 5 7 0 4 4 7-1z" fill="#ff7db3" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M30 8V1l9 3-9 3" fill="#ffcf24" stroke="#1b1530" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  // Wrong Form!: a paper with a red cross stamped on it
  form: `<svg class="art art-form" viewBox="0 0 44 46" aria-hidden="true">
    <path d="M6 3h23l9 9v31H6z" fill="#fff" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/><path d="M29 3v9h9" fill="#e3def0" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M12 12h11M12 18h20M12 24h20M12 30h9" stroke="#8c85a0" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="29" cy="32" r="10" fill="#fff" stroke="#f2402b" stroke-width="3"/><path d="M25 28l8 8M33 28l-8 8" stroke="#f2402b" stroke-width="3" stroke-linecap="round"/></svg>`,
  train: `<svg class="art art-train" viewBox="0 0 66 42" aria-hidden="true">
    <circle cx="16" cy="6" r="3.2" fill="#cbd5e1"/><circle cx="21" cy="3.5" r="2.4" fill="#e2e8f0"/>
    <path d="M13 10h7l-1 6h-5z" fill="#111827"/>
    <rect x="8" y="15" width="34" height="14" rx="6" fill="#111827"/>
    <rect x="40" y="7" width="17" height="22" rx="1.5" fill="#1f2937"/>
    <rect x="44" y="10" width="9" height="7" rx="1" fill="#fde68a"/>
    <path d="M8 23l-6 6h8z" fill="#374151"/><rect x="5" y="19" width="5" height="4" rx="1" fill="#fbbf24"/>
    <rect x="6" y="29" width="54" height="3" fill="#374151"/>
    <circle cx="17" cy="34" r="5" fill="#111827" stroke="#9ca3af" stroke-width="1.5"/>
    <circle cx="30" cy="34" r="5" fill="#111827" stroke="#9ca3af" stroke-width="1.5"/>
    <circle cx="48" cy="33" r="6" fill="#111827" stroke="#9ca3af" stroke-width="1.5"/>
    <path d="M17 34h31" stroke="#9ca3af" stroke-width="1.6"/></svg>`,
  windmill: `<svg class="art art-windmill" viewBox="0 0 44 48" aria-hidden="true">
    <path d="M19.5 20h5l2 26h-9z" fill="#fff" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    ${[0, 120, 240].map(a => `<path d="M22 18c-4-5-3-12 0-16 3 4 4 11 0 16z" fill="#63ccff" stroke="#1b1530" stroke-width="1.8" stroke-linejoin="round" transform="rotate(${a} 22 18)"/>`).join('')}
    <circle cx="22" cy="18" r="3.4" fill="#ffcf24" stroke="#1b1530" stroke-width="1.8"/></svg>`,
  watertower: `<svg class="art art-watertower" viewBox="0 0 44 48" aria-hidden="true">
    <path d="M13 26L9 46M31 26l4 20M22 26v20M11 37h22" fill="none" stroke="#1b1530" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M7 13h30v15q-15 5-30 0z" fill="#2f9bff" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M22 2L4 14h36z" fill="#f2402b" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M22 16c0 0-4 4.5-4 7a4 4 0 0 0 8 0c0-2.5-4-7-4-7z" fill="#fff"/></svg>`,
  broom: `<svg class="art art-broom" viewBox="0 0 44 46" aria-hidden="true">
    <path d="M36 3L22 24" stroke="#1b1530" stroke-width="6.5" stroke-linecap="round"/><path d="M36 3L22 24" stroke="#b8743a" stroke-width="3" stroke-linecap="round"/>
    <path d="M15 19l13 9-2 4-14-9z" fill="#f2402b" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M12 23l14 9q-3 8-7 12L3 33q6-4 9-10z" fill="#ffcf24" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M14 29l-5 8M19 32l-5 8" stroke="#a16207" stroke-width="2" stroke-linecap="round"/></svg>`,
  fountain: `<svg class="art art-fountain" viewBox="0 0 48 46" aria-hidden="true">
    <path d="M24 20V7M24 8q-9-6-12 9M24 8q9-6 12 9" fill="none" stroke="#2f9bff" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M21 22h6l2 14H19z" fill="#d9d3e6" stroke="#1b1530" stroke-width="2"/>
    <path d="M10 19h28q-2 7-14 7t-14-7z" fill="#d9d3e6" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/>
    <path d="M3 33h42l-4 11H7z" fill="#d9d3e6" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/><path d="M5 33h38l-1 4H6z" fill="#63ccff"/></svg>`,
  arrow: `<svg class="art art-arrow" viewBox="0 0 64 34" aria-hidden="true">
    <path d="M62 11H24V2L2 17l22 15v-9h38z" fill="#3d6bff" stroke="#0b1d4a" stroke-width="2" stroke-linejoin="round"/></svg>`,
  // the Queue: posts with a rope between them, in front of the counter
  ropes: `<svg class="art art-ropes" viewBox="0 0 48 40" aria-hidden="true">
    <path d="M13 3h22v13H13z" fill="#fff8ea" stroke="#1b1530" stroke-width="2" stroke-linejoin="round"/><path d="M10 16h28" stroke="#1b1530" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="24" cy="8.5" r="3" fill="#1b1530"/><path d="M19 15q5-7 10 0z" fill="#1b1530"/>
    <path d="M7 22q8.5 10 17 0 8.5 10 17 0" fill="none" stroke="#f2402b" stroke-width="3.5" stroke-linecap="round"/>
    ${[7, 24, 41].map(x => `<path d="M${x} 21v15" stroke="#1b1530" stroke-width="3.5"/><path d="M${x - 4} 37h8" stroke="#1b1530" stroke-width="3" stroke-linecap="round"/><circle cx="${x}" cy="20" r="3" fill="#ffcf24" stroke="#1b1530" stroke-width="1.5"/>`).join('')}</svg>`,
};

// where the pips are on a die's face, in rows of three
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
// the turbo game's third die: +1..3, the estate agent (a key) or the tram
const SPEED_FACE = {
  mr: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M14 18L26 6M21 11l4 4M24 8l3 3" stroke="#111827" stroke-width="6" stroke-linecap="round"/><circle cx="10" cy="22" r="7.5" fill="#111827"/><path d="M14 18L26 6M21 11l4 4M24 8l3 3" stroke="#ffcf24" stroke-width="3" stroke-linecap="round"/><circle cx="10" cy="22" r="4.5" fill="none" stroke="#ffcf24" stroke-width="3"/></svg>',
  bus: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 9V4M10 3h12" stroke="#111827" stroke-width="2" stroke-linecap="round"/><rect x="6" y="8" width="20" height="18" rx="4" fill="#f59e0b" stroke="#78350f" stroke-width="1.5"/><rect x="9" y="11" width="6" height="7" rx="1" fill="#e0f2fe"/><rect x="17" y="11" width="6" height="7" rx="1" fill="#e0f2fe"/><circle cx="10.5" cy="22" r="1.6" fill="#fff"/><circle cx="21.5" cy="22" r="1.6" fill="#fff"/><path d="M4 29h24" stroke="#111827" stroke-width="2" stroke-linecap="round"/></svg>',
};
