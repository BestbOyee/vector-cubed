import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DRONES } from '../config/dronesConfig';
import { MAPS } from '../config/mapsConfig';
import {
  buyDrone,
  buySkin,
  buyUpgrade,
  clearProfile,
  equipDrone,
  equipSkin,
  loadProfile,
  saveProfile,
  syncAchievements,
} from '../game/profile';
import { applyUpgrades, equippedSkin } from '../game/upgrades';

// Start on a fully migrated arena so the first load has terrain and prop
// collision; verdant is the park-style default.
const DEFAULT_ARENA_ID = 'verdant';

/**
 * Menu, profile, economy and input-mode state for the game shell. The world and
 * the flight loop are built on top of this state; nothing here touches three.js.
 */
export function useGameShell() {
  const containerRef = useRef(null);
  const [profile, setProfile] = useState(loadProfile);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  // 'home' pauses the sim behind the menu overlay; 'game' is live flight.
  const [screen, setScreen] = useState('home');
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const [mode, setMode] = useState('sandbox');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [campaignLevel, setCampaignLevel] = useState(1);
  const campaignLevelRef = useRef(campaignLevel);
  campaignLevelRef.current = campaignLevel;
  const [campaignState, setCampaignState] = useState(null);
  const [runResult, setRunResult] = useState(null);
  const [toast, setToast] = useState(null);

  // The equipped airframe is the single source of truth: the HUD's loadout tab
  // and the shop both write `profile.equipped`, and the world rebuilds off it.
  const selectedDrone = DRONES.find((drone) => drone.id === profile.equipped) ?? DRONES[0];
  // Garage modules scale the catalog frame into the airframe actually flown;
  // buying one changes `profile.upgrades`, which rebuilds the paused world.
  const airframe = useMemo(
    () => applyUpgrades(selectedDrone, profile.upgrades?.[selectedDrone.id]),
    [selectedDrone, profile.upgrades]
  );
  const skin = equippedSkin(profile);
  const [selectedMap, setSelectedMap] = useState(
    () => MAPS.find((map) => map.id === DEFAULT_ARENA_ID) ?? MAPS[0]
  );
  const [telemetry, setTelemetry] = useState({
    altitude: '0.0',
    speed: '0.0',
    throttle: '0',
    heading: 0,
    position: { x: 0, z: 0 },
    rotationY: 0,
    arenaRadius: 390,
    boostGauge: 1,
    boostReady: true,
  });
  const [combatState, setCombatState] = useState({
    health: 1000,
    maxHealth: 1000,
    kills: 0,
    score: 0,
    isDead: false,
    respawnCountdown: 0,
    hitMarker: false,
    playerDamageFlash: false,
    damageEvent: null,
    radarEnemies: [],
    ammo: 24,
    maxAmmo: 24,
    isReloading: false,
    reloadProgress: 0,
    secondaryMode: 'MICRO',
    secondaryId: 'micro',
    secondaryAmmo: 3,
    secondaryMax: 3,
    secondaryReady: true,
    lockProgress: 0,
    activeReloadReady: false,
    muzzleBonus: 1,
  });
  const [visionMode, setVisionMode] = useState(0);
  const [cameraMode, setCameraMode] = useState('CHASE');
  const cameraModeRef = useRef('CHASE');
  cameraModeRef.current = cameraMode;
  const toggleCamera = useCallback(() => {
    setCameraMode((prev) => (prev === 'CHASE' ? 'FPV' : 'CHASE'));
  }, []);
  // The flight loop installs its run API here. Deploy is fired one frame after
  // the screen switch so the loop effect is live when the run starts.
  const gameRef = useRef({});

  // Save the profile whenever it changes: coins, purchases and campaign clears
  // survive a reload with no backend.
  useEffect(() => {
    saveProfile(profile);
  }, [profile]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(timer);
  }, [toast]);

  // Stable across renders: the flight loop awards kills and run payouts from
  // inside its animation frame.
  const grant = useCallback((next) => {
    const synced = syncAchievements(next);
    profileRef.current = synced.profile;
    setProfile(synced.profile);
    if (synced.unlocked.length > 0) {
      setToast(`Award: ${synced.unlocked[0].name} +${synced.unlocked[0].reward}`);
    }
  }, []);

  const handleDeploy = (nextMode, level = 1) => {
    setMode(nextMode);
    setCampaignLevel(level);
    setRunResult(null);
    setScreen('game');
    // The world is already built and paused behind the menu, so the run API is
    // live; wait one frame so the screen change commits first.
    requestAnimationFrame(() => {
      if (nextMode === 'campaign') gameRef.current.startCampaign?.(level, { endless: false });
      else if (nextMode === 'endless') gameRef.current.startCampaign?.(1, { endless: true });
      else gameRef.current.startSandbox?.();
    });
  };

  const handleExit = () => {
    setScreen('home');
    setCampaignState(null);
  };

  const handleBuy = (drone) => grant(buyDrone(profileRef.current, drone));
  const handleBuyUpgrade = (moduleId) =>
    grant(buyUpgrade(profileRef.current, selectedDrone, moduleId));
  const handleBuySkin = (nextSkin) => grant(buySkin(profileRef.current, nextSkin));
  const handleEquipSkin = (skinId) => setProfile(equipSkin(profileRef.current, skinId));

  // A campaign run belongs to one map and one airframe: swapping either one
  // rebuilds the world, so the run is abandoned instead of silently desyncing
  // the HUD from a dead CombatManager.
  const inLiveCampaign = () =>
    (modeRef.current === 'campaign' || modeRef.current === 'endless') && screenRef.current === 'game';
  const handleEquip = (droneId) => {
    if (inLiveCampaign()) return;
    setProfile(equipDrone(profileRef.current, droneId));
  };
  const handleSelectMap = (map) => {
    if (inLiveCampaign()) {
      setScreen('home');
      setCampaignState(null);
    }
    setSelectedMap(map);
  };
  const handleReset = () => {
    const fresh = clearProfile();
    profileRef.current = fresh;
    setProfile(fresh);
    setRunResult(null);
  };

  return {
    containerRef,
    profile,
    profileRef,
    screen,
    screenRef,
    mode,
    modeRef,
    campaignState,
    setCampaignState,
    runResult,
    setRunResult,
    setScreen,
    toast,
    selectedDrone,
    airframe,
    skin,
    selectedMap,
    telemetry,
    setTelemetry,
    combatState,
    setCombatState,
    visionMode,
    setVisionMode,
    cameraMode,
    cameraModeRef,
    toggleCamera,
    gameRef,
    grant,
    handleDeploy,
    handleExit,
    handleBuy,
    handleBuyUpgrade,
    handleBuySkin,
    handleEquipSkin,
    handleEquip,
    handleSelectMap,
    handleReset,
  };
}
