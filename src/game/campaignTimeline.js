import { MAPS } from '../config/mapsConfig';
import { CHAPTERS } from './narrative/campaignChapters';
import { LEVELS_PER_MAP } from './CampaignRun';

/**
 * Story route: the chapter order is authoritative, not the order of the MAPS
 * catalog. A later arena stays locked until the previous operation's final
 * mission is cleared. DEV access bypasses the gate for testing.
 */
export const CAMPAIGN_ROUTE = CHAPTERS.map((chapter) => {
  const map = MAPS.find((candidate) => candidate.id === chapter.id);
  return map ? { chapter, map } : null;
}).filter(Boolean);

const ROUTE_BY_MAP = new Map(CAMPAIGN_ROUTE.map((node, index) => [node.map.id, { ...node, index }]));

export function campaignNode(mapId) {
  return ROUTE_BY_MAP.get(mapId) ?? null;
}

export function previousCampaignNode(mapId) {
  const node = campaignNode(mapId);
  if (!node || node.index === 0) return null;
  return CAMPAIGN_ROUTE[node.index - 1] ?? null;
}

export function isMapUnlocked(profile, mapId, devMode = false) {
  const node = campaignNode(mapId);
  if (!node) return true;
  if (devMode || node.index === 0) return true;

  const ownProgress = profile?.campaign?.[mapId] ?? 0;
  if (ownProgress > 0) return true;

  const previous = previousCampaignNode(mapId);
  if (!previous) return true;
  return (profile?.campaign?.[previous.map.id] ?? 0) >= LEVELS_PER_MAP;
}

export function mapUnlockRequirement(profile, mapId, devMode = false) {
  if (isMapUnlocked(profile, mapId, devMode)) return null;
  return previousCampaignNode(mapId)?.chapter ?? null;
}

export function campaignProgress(profile, mapId) {
  return Math.min(LEVELS_PER_MAP, Math.max(0, profile?.campaign?.[mapId] ?? 0));
}

export { ACT_LABELS } from './narrative/campaignChapters';
