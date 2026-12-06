/**
 * "The Tethered Sky" cast registry.
 *
 * Pure data: the radio HUD reads `tag`, `color` and `accent` to style a
 * transmission, and `CharacterEmblem` switches on `emblem` for its procedural
 * vector path. No image, font or audio file is involved. Keys are the speaker
 * ids used by `dialogueScripts.js` and the transmission queue.
 */
export const CHARACTERS = {
  ANVIL: {
    id: 'ANVIL',
    name: 'Mara "Anvil" Vance',
    tag: '// HAMMER-ACTUAL [MARA VANCE]',
    role: 'Chief Mechanic & Handler',
    faction: 'Rogue Riggers',
    color: '#F59E0B',
    accent: '#D97706',
    emblem: 'anvil',
  },
  ECHO9: {
    id: 'ECHO9',
    name: 'ECHO-9',
    tag: '// ECHO-09 [AI CORE]',
    role: 'Recovered Tactical Sub-Mind',
    faction: 'Salvaged Aegis Core',
    color: '#06B6D4',
    accent: '#0891B2',
    emblem: 'eye',
  },
  KESTREL: {
    id: 'KESTREL',
    name: 'Kestrel',
    tag: '// APEX-01 [KESTREL]',
    role: 'Syndicate Ace Pilot',
    faction: 'Aegis Black Ops',
    color: '#EF4444',
    accent: '#B91C1C',
    emblem: 'falcon',
  },
  HALCYON: {
    id: 'HALCYON',
    name: 'Director Halcyon',
    tag: '// AEGIS-PRIME',
    role: 'Supreme Commander',
    faction: 'Aegis Orbital Hegemony',
    color: '#E2E8F0',
    accent: '#94A3B8',
    emblem: 'laurel',
  },
  AEGIS: {
    id: 'AEGIS',
    name: 'Aegis Automated Fleet',
    tag: '// AUTOMATED PROTOCOL',
    role: 'Defense Subnet',
    faction: 'Aegis Orbital Hegemony',
    color: '#F43F5E',
    accent: '#9F1239',
    emblem: 'hex',
  },
};

/** Character for a speaker id, or `null` for an unknown one. */
export function characterFor(id) {
  return CHARACTERS[id] ?? null;
}
