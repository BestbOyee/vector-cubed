/**
 * The starter save shape. Shared by the browser profile loader and the game
 * server so a newly registered pilot starts with exactly the same data as a
 * fresh local guest.
 */
export function defaultProfile() {
  return {
    scrap: 0,
    owned: ['VAGRANT'],
    equipped: 'VAGRANT',
    // mapId -> highest cleared level (0 means none)
    campaign: {},
    // Best runs: campaign is mapId -> level -> { time, kills }; endless is
    // mapId -> { time, kills }; race is mapId -> { time, gates }. Times are
    // seconds.
    records: { campaign: {}, endless: {}, race: {} },
    stats: { kills: 0, runs: 0, cleared: 0 },
    achievements: {},
    // Cosmetic titles earned in Battle Royale (e.g. STRATOSPHERIC GHOST).
    titles: [],
    title: '',
    // droneId -> { plating, weapons, motors } levels
    upgrades: {},
    skins: ['factory'],
    skin: 'factory',
  };
}
