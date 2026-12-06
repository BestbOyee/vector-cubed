import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DRONES } from '../config/dronesConfig';
import { MAPS } from '../config/mapsConfig';
import {
  buyDrone,
  buySkin,
  buyUpgrade,
  clearGuestProfile,
  clearProfile,
  defaultProfile,
  equipDrone,
  equipSkin,
  loadGuestProfile,
  loadProfile,
  normalizeProfile,
  saveGuestProfile,
  saveProfile,
  syncAchievements,
} from '../game/profile';
import { applyUpgrades, equippedSkin } from '../game/upgrades';
import {
  commitSession,
  flushProfileSync,
  getStoredUser,
  getSyncState,
  installBeforeUnloadSync,
  isLoggedIn,
  login as loginRequest,
  logout as logoutSession,
  pullProfile,
  register as registerRequest,
  scheduleProfileSync,
  subscribeAuth,
  subscribeSync,
} from '../services/auth';

// Start on a fully migrated arena so the first load has terrain and prop
// collision; verdant is the park-style default.
const DEFAULT_ARENA_ID = 'verdant';

// Registration asks before a guest's coins/campaign progress is replaced by a
// starter cloud save. Cosmetic-only changes count too, so a bought paint job
// is never silently discarded.
function hasLocalProgress(profile) {
  return Boolean(
    profile &&
      (profile.coins > 0 ||
        profile.stats?.kills > 0 ||
        profile.stats?.runs > 0 ||
        profile.stats?.cleared > 0 ||
        profile.owned?.length > 1 ||
        Object.keys(profile.campaign || {}).length > 0 ||
        Object.keys(profile.achievements || {}).length > 0 ||
        profile.skins?.length > 1)
  );
}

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

  // Account state is a thin mirror of the token in `services/auth`; the save
  // itself remains the local profile object so the game boots as a guest even
  // when the companion server is not running.
  const [authUser, setAuthUser] = useState(() => getStoredUser());
  const [syncStatus, setSyncStatus] = useState(() =>
    getSyncState().status === 'idle' && isLoggedIn() ? 'pending' : getSyncState().status
  );
  const [authOpen, setAuthOpen] = useState(false);
  const [authChoice, setAuthChoice] = useState(false);
  const pendingAuthRef = useRef(null);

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

  // Save locally on every change, and queue a debounced cloud save for signed-in
  // pilots. Guests never touch the network.
  useEffect(() => {
    saveProfile(profile);
    if (authUser) scheduleProfileSync(profile);
  }, [profile, authUser]);

  useEffect(() => subscribeSync((state) => setSyncStatus(state.status)), []);
  useEffect(() => subscribeAuth((user) => setAuthUser(user)), []);
  useEffect(() => {
    installBeforeUnloadSync();
  }, []);

  const adoptProfile = useCallback((next) => {
    const normalized = normalizeProfile(next);
    profileRef.current = normalized;
    setProfile(normalized);
    saveProfile(normalized);
    return normalized;
  }, []);

  // On a reload with a live token, the cloud save replaces the local copy (the
  // blueprint's new-device rule). An offline/expired fetch leaves the local
  // profile playable instead of blocking boot.
  useEffect(() => {
    if (!isLoggedIn()) return undefined;
    let cancelled = false;
    pullProfile()
      .then((cloud) => {
        if (cancelled) return;
        adoptProfile(cloud);
        setSyncStatus('synced');
      })
      .catch((error) => {
        if (cancelled) return;
        if (error?.status === 401) {
          logoutSession();
          return;
        }
        setSyncStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [adoptProfile]);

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

  const handleAuthOpen = () => {
    pendingAuthRef.current = null;
    setAuthChoice(false);
    setAuthOpen(true);
  };

  const handleAuthClose = () => {
    pendingAuthRef.current = null;
    setAuthChoice(false);
    setAuthOpen(false);
  };

  const handleAuthLogin = async (username, password) => {
    try {
      const session = await loginRequest(username, password);
      if (!authUser) saveGuestProfile(profileRef.current);
      commitSession(session);
      setAuthUser(session.user);
      adoptProfile(session.profile);
      setSyncStatus('synced');
      setAuthChoice(false);
      setAuthOpen(false);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.code || 'SERVER_ERROR' };
    }
  };

  const handleAuthRegister = async (username, password) => {
    try {
      const session = await registerRequest(username, password);
      // Keep the guest's local progress until they choose which side wins.
      if (!authUser && hasLocalProgress(profileRef.current)) {
        pendingAuthRef.current = session;
        setAuthChoice(true);
        return { ok: true, choice: true };
      }
      if (!authUser) saveGuestProfile(profileRef.current);
      commitSession(session);
      setAuthUser(session.user);
      adoptProfile(session.profile);
      setSyncStatus('synced');
      setAuthChoice(false);
      setAuthOpen(false);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.code || 'SERVER_ERROR' };
    }
  };

  const handleAuthChoice = (choice) => {
    const session = pendingAuthRef.current;
    if (!session) return;
    saveGuestProfile(profileRef.current);
    commitSession(session);
    setAuthUser(session.user);

    const nextProfile = choice === 'upload' ? profileRef.current : session.profile;
    adoptProfile(nextProfile);
    pendingAuthRef.current = null;
    setAuthChoice(false);
    setAuthOpen(false);
    flushProfileSync(nextProfile);
  };

  const handleAuthLogout = () => {
    logoutSession();
    pendingAuthRef.current = null;
    setAuthChoice(false);
    setAuthOpen(false);
    setSyncStatus('idle');
    adoptProfile(loadGuestProfile() ?? defaultProfile());
  };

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

  // A level clear/fail ends the sortie on its own debrief screen. These three
  // actions are the only ways out of it; each one starts (or leaves) a run
  // explicitly instead of resuming the finished world behind the menu.
  const handleResultNext = () => {
    if (!runResult?.nextLevel) return;
    handleDeploy('campaign', runResult.nextLevel);
  };
  const handleResultRetry = () => {
    if (!runResult) return;
    handleDeploy(runResult.endless ? 'endless' : 'campaign', runResult.level ?? 1);
  };
  const handleResultCommand = () => {
    setRunResult(null);
    setScreen('home');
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
    clearGuestProfile();
    profileRef.current = fresh;
    setProfile(fresh);
    setRunResult(null);
    if (authUser) flushProfileSync(fresh);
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
    authUser,
    syncStatus,
    guestHasProgress: hasLocalProgress(profile),
    authOpen,
    authChoice,
    handleAuthOpen,
    handleAuthClose,
    handleAuthLogin,
    handleAuthRegister,
    handleAuthChoice,
    handleAuthLogout,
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
    handleResultNext,
    handleResultRetry,
    handleResultCommand,
    handleBuy,
    handleBuyUpgrade,
    handleBuySkin,
    handleEquipSkin,
    handleEquip,
    handleSelectMap,
    handleReset,
  };
}
