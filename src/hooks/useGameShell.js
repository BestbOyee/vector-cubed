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
import { applyPerk } from '../game/perks';
import { LEVELS_PER_MAP } from '../game/CampaignRun';
import { isMapUnlocked, mapUnlockRequirement } from '../game/campaignTimeline';
import {
  createDevProfile,
  DEV_SCRAP,
  isDevCredentials,
  isDevSession,
  setDevSession,
} from '../game/devMode';
import {
  applyGraphicsPreset,
  assignBinding,
  loadSettings,
  normalizeSettings,
  restoreDefaultBindings,
  saveSettings,
} from '../game/settings';
import { weaponFor, modulesLabel } from '../config/rigConfig';
import { dailyPlan } from '../game/dailyChallenge';
import { useBattleRoyale } from './useBattleRoyale';
import { useDailyChallenge } from './useDailyChallenge';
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

// Top-level lifecycle. The world is only mounted for PLAYING/PAUSED; entering
// MENU, HANGAR or GAME_OVER unmounts the scene, input listeners and render loop.
export const APP_STATES = Object.freeze({
  MENU: 'MENU',
  HANGAR: 'HANGAR',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  GAME_OVER: 'GAME_OVER',
});

// Every screen change goes through this table. A stale timer, result callback or
// double-click cannot jump straight into an impossible state.
const APP_TRANSITIONS = Object.freeze({
  MENU: ['HANGAR', 'PLAYING'],
  HANGAR: ['MENU', 'PLAYING'],
  PLAYING: ['PAUSED', 'GAME_OVER', 'MENU'],
  PAUSED: ['PLAYING', 'MENU', 'GAME_OVER'],
  GAME_OVER: ['MENU', 'HANGAR', 'PLAYING'],
});

// Start on a fully migrated arena so the first load has terrain and prop
// collision; verdant is the park-style default.
const DEFAULT_ARENA_ID = 'verdant';

// Registration asks before a guest's Scrap/campaign progress is replaced by a
// starter cloud save. Cosmetic-only changes count too, so a bought paint job
// is never silently discarded.
function hasLocalProgress(profile) {
  return Boolean(
    profile &&
      (profile.scrap > 0 ||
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
  const [settings, setSettings] = useState(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [appState, setAppState] = useState(APP_STATES.MENU);
  const appStateRef = useRef(APP_STATES.MENU);
  appStateRef.current = appState;
  const transitionAppState = useCallback((next) => {
    const current = appStateRef.current;
    if (current === next) return;
    if (!(APP_TRANSITIONS[current] || []).includes(next)) return;
    appStateRef.current = next;
    setAppState(next);
  }, []);
  // The home screen is menu/hangar only; it is never an overlay over a live
  // world. `homeTab` is controlled here so the lifecycle state reflects it.
  const [homeTab, setHomeTab] = useState('DEPLOY');
  const [mode, setMode] = useState('campaign');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [campaignLevel, setCampaignLevel] = useState(1);
  const campaignLevelRef = useRef(campaignLevel);
  campaignLevelRef.current = campaignLevel;
  const [campaignState, setCampaignState] = useState(null);
  const [runResult, setRunResult] = useState(null);
  // A run is a complete world generation: every launch increments the id and
  // remounts GameSession, so no entity, timer or manager survives a level switch.
  const [run, setRun] = useState(null);
  const runRef = useRef(null);
  runRef.current = run;
  const runSequence = useRef(0);
  const [toast, setToast] = useState(null);
  const battleRoyale = useBattleRoyale();
  const brMatchConsumedRef = useRef(null);
  const brEndConsumedRef = useRef(null);

  // DEV tools stay in the shell so the home menu and pause overlay share one
  // state. `devRef` is the live, render-free channel the world reads each frame
  // (toggling while paused must not rebuild the scene).
  const [devOpen, setDevOpen] = useState(false);
  const [devInvulnerable, setDevInvulnerable] = useState(false);
  const [devTimeScale, setDevTimeScale] = useState(1);
  // A detached orbit view around the live airframe, for reading a map or a
  // boss without flying. Read from `devRef` every frame like the other tools.
  const [devFreeCamera, setDevFreeCamera] = useState(false);
  const devRef = useRef({ invulnerable: false, timeScale: 1, freeCamera: false });
  devRef.current = {
    invulnerable: devInvulnerable,
    timeScale: devTimeScale,
    freeCamera: devFreeCamera,
  };

  // Account state is a thin mirror of the token in `services/auth`; the save
  // itself remains the local profile object so the game boots as a guest even
  // when the companion server is not running.
  // DEV is a local-only account: no JWT is created, so the cloud sync paths
  // below never see it. The flag survives reloads until the tester logs out.
  const [devMode, setDevMode] = useState(isDevSession);
  const [authUser, setAuthUser] = useState(() =>
    isDevSession() ? { username: 'DEV', dev: true } : getStoredUser()
  );
  const [syncStatus, setSyncStatus] = useState(() => {
    if (isDevSession()) return 'idle';
    return getSyncState().status === 'idle' && isLoggedIn() ? 'pending' : getSyncState().status;
  });
  const [authOpen, setAuthOpen] = useState(false);
  const [authChoice, setAuthChoice] = useState(false);
  const pendingAuthRef = useRef(null);

  // Daily challenge: today's arena and level, the one-attempt gate and the
  // board. It is independent of the campaign, so it lives beside the profile
  // rather than inside the run state.
  const daily = useDailyChallenge({ authUser, devMode });
  const dailySubmittedRef = useRef(null);
  // The mission perk is chosen in the briefing and lives for one run, so it is
  // state here rather than part of the saved profile.
  const [runPerk, setRunPerk] = useState('');
  const runPerkRef = useRef(runPerk);
  runPerkRef.current = runPerk;

  // The equipped airframe is the single source of truth: the HUD's loadout tab
  // and the shop both write `profile.equipped`, and the world rebuilds off it.
  const selectedDrone = DRONES.find((drone) => drone.id === profile.equipped) ?? DRONES[0];
  // Garage modules scale the catalog frame into the airframe actually flown;
  // buying one changes `profile.upgrades`, which rebuilds the paused world.
  const airframe = useMemo(
    () =>
      applyPerk(
        applyUpgrades(selectedDrone, profile.upgrades?.[selectedDrone.id]),
        runPerk
      ),
    [selectedDrone, profile.upgrades, runPerk]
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
    shield: 0,
    maxShield: 0,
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
    if (authUser && !devMode) scheduleProfileSync(profile);
  }, [profile, authUser, devMode]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => subscribeSync((state) => setSyncStatus(state.status)), []);
  useEffect(() => subscribeAuth((user) => setAuthUser(user)), []);

  // Esc is the only pause toggle. It is deliberately active only while a run
  // is mounted; the home screen and debrief own their separate navigation.
  useEffect(() => {
    if (appState !== APP_STATES.PLAYING && appState !== APP_STATES.PAUSED) return undefined;
    // The DEV panel owns Escape while it is open: close the panel without
    // resuming the mission underneath it.
    if (devOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.code !== 'Escape' || event.repeat) return;
      event.preventDefault();
      transitionAppState(
        appState === APP_STATES.PLAYING ? APP_STATES.PAUSED : APP_STATES.PLAYING
      );
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appState, devOpen, transitionAppState]);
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

  const updateSettings = useCallback((patch) => {
    setSettings((prev) => normalizeSettings({ ...prev, ...patch }));
  }, []);

  const updateBinding = useCallback((action, code) => {
    setSettings((prev) =>
      normalizeSettings({ ...prev, bindings: assignBinding(prev.bindings, action, code) })
    );
  }, []);

  const resetBindings = useCallback(() => {
    setSettings((prev) => restoreDefaultBindings(prev));
  }, []);

  const selectGraphicsPreset = useCallback((preset) => {
    setSettings((prev) => applyGraphicsPreset(prev, preset));
  }, []);

  const handleExportProfile = useCallback(async () => {
    const text = JSON.stringify(profileRef.current);
    try {
      await navigator.clipboard.writeText(text);
      setToast('Profile JSON copied to clipboard');
      return true;
    } catch {
      // Clipboard permission is not guaranteed; a download is the fallback.
      try {
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'vector3-profile.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        setToast('Profile downloaded');
        return true;
      } catch {
        setToast('Export failed');
        return false;
      }
    }
  }, []);

  const handleImportProfile = useCallback(
    (text) => {
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not a profile');
        }
        const imported = adoptProfile(parsed);
        setRunResult(null);
        setToast('Profile imported');
        if (authUser) flushProfileSync(imported);
        return { ok: true };
      } catch {
        setToast('Import failed — invalid profile JSON');
        return { ok: false };
      }
    },
    [adoptProfile, authUser]
  );

  // On a reload with a live token, the cloud save replaces the local copy (the
  // blueprint's new-device rule). An offline/expired fetch leaves the local
  // profile playable instead of blocking boot.
  useEffect(() => {
    if (devMode || !isLoggedIn()) return undefined;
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

  const enterDevMode = () => {
    if (!authUser) saveGuestProfile(profileRef.current);
    setDevSession(true);
    setDevMode(true);
    setAuthUser({ username: 'DEV', dev: true });
    adoptProfile(createDevProfile(profileRef.current));
    setSyncStatus('idle');
    setDevOpen(false);
    setDevInvulnerable(false);
    setDevTimeScale(1);
    setDevFreeCamera(false);
    setAuthChoice(false);
    setAuthOpen(false);
    pendingAuthRef.current = null;
  };

  const handleDevOpen = () => {
    if (devMode) setDevOpen(true);
  };
  const handleDevClose = () => setDevOpen(false);
  const handleDevToggleInvulnerable = () => setDevInvulnerable((value) => !value);
  const handleDevTimeScale = (value) => {
    if (value === 0.5 || value === 1 || value === 2) setDevTimeScale(value);
  };
  const handleDevTopUp = () => {
    if (!devMode) return;
    grant({
      ...profileRef.current,
      scrap: Math.max(profileRef.current.scrap, DEV_SCRAP),
    });
    setToast('DEV: Scrap topped up');
  };
  const handleDevSkipWave = () => {
    if (!devMode) return;
    if (appStateRef.current !== APP_STATES.PLAYING && appStateRef.current !== APP_STATES.PAUSED) {
      setToast('DEV: start a mission first');
      return;
    }
    const cleared = gameRef.current?.devSkipWave?.();
    setToast(cleared ? 'DEV: wave cleared' : 'DEV: no active wave');
  };
  const handleDevSpawnBoss = () => {
    if (!devMode) return;
    if (appStateRef.current !== APP_STATES.PLAYING && appStateRef.current !== APP_STATES.PAUSED) {
      setToast('DEV: start a mission first');
      return;
    }
    const spawned = gameRef.current?.devSpawnBoss?.();
    setToast(spawned ? 'DEV: Dreadnought inbound' : 'DEV: no active run');
  };
  const handleDevTeleport = () => {
    if (!devMode) return;
    if (appStateRef.current !== APP_STATES.PLAYING && appStateRef.current !== APP_STATES.PAUSED) {
      setToast('DEV: start a mission first');
      return;
    }
    const moved = gameRef.current?.devTeleportBeacon?.();
    setToast(moved ? 'DEV: dropped on the pad' : 'DEV: beacon is not armed yet');
  };
  const handleDevToggleFreeCamera = () => {
    if (!devMode) return;
    setDevFreeCamera((value) => !value);
  };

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
    if (isDevCredentials(username, password)) {
      enterDevMode();
      return { ok: true, dev: true };
    }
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
    if (isDevCredentials(username, password)) {
      enterDevMode();
      return { ok: true, dev: true };
    }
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
    setDevSession(false);
    setDevMode(false);
    setDevOpen(false);
    setDevInvulnerable(false);
    setDevTimeScale(1);
    pendingAuthRef.current = null;
    setAuthChoice(false);
    setAuthOpen(false);
    setSyncStatus('idle');
    adoptProfile(loadGuestProfile() ?? defaultProfile());
  };

  const handleHomeTab = (tab) => {
    setHomeTab(tab);
    transitionAppState(tab === 'DEPLOY' ? APP_STATES.MENU : APP_STATES.HANGAR);
  };

  const handleDeploy = (nextMode, level = 1, mapOverride = null, options = {}) => {
    if (
      nextMode !== 'campaign' &&
      nextMode !== 'endless' &&
      nextMode !== 'battleRoyale' &&
      nextMode !== 'race'
    ) {
      return;
    }
    if (nextMode === 'battleRoyale' && !battleRoyale.match) return;
    const nextMap = mapOverride ?? selectedMap;
    // A relay host can bring a lower-progress friend into a later arena; the
    // campaign and endless routes remain gated by the local story timeline.
    // A daily challenge is the one exception: the day picks an arena for
    // everyone, cleared or not.
    if (
      nextMode !== 'battleRoyale' &&
      !options.daily &&
      !isMapUnlocked(profileRef.current, nextMap.id, devMode)
    ) {
      setToast(`Complete the previous operation to unlock ${nextMap.name}`);
      return;
    }
    if (mapOverride) setSelectedMap(mapOverride);
    // A perk belongs to a mission attempt: the briefing passes the one the pilot
    // picked, and every other mode deploys clean.
    const perkId = nextMode === 'campaign' || nextMode === 'endless' ? options.perk ?? '' : '';
    const deployedAirframe = applyPerk(airframe, perkId);
    setRunPerk(perkId);
    runSequence.current += 1;
    const nextRun = {
      id: runSequence.current,
      mode: nextMode,
      level: nextMode === 'campaign' ? level : 1,
      brMatchId: nextMode === 'battleRoyale' ? battleRoyale.match.matchId : null,
      // A co-op room is still a battle-Royale run for the flight loop (remote
      // pilots, relay clock, no campaign writes); `coop` only adds the hostile
      // mirror and the wave strip.
      coop: nextMode === 'battleRoyale' && battleRoyale.match?.room?.mode === 'coop',
      daily: options.daily ?? null,
      perk: perkId,
    };
    runRef.current = nextRun;
    setRun(nextRun);
    setMode(nextMode);
    setCampaignLevel(nextRun.level);
    setCampaignState(null);
    setRunResult(null);
    // Clear every HUD readout before the new world publishes its first frame;
    // no previous mission's hull, boost, ammo or clock can flash through.
    setTelemetry((prev) => ({
      ...prev,
      altitude: '0.0',
      speed: '0.0',
      throttle: '0',
      heading: 0,
      position: { x: 0, z: 0 },
      rotationY: 0,
      boostGauge: 1,
      boostReady: true,
      missionTime: 0,
      radarJammed: false,
      updraft: 0,
      proximity: null,
      spectator: null,
      leadFrame: { visible: false, x: 50, y: 50, locked: false },
      diagnostics: undefined,
    }));
    setCombatState((prev) => ({
      ...prev,
      health: deployedAirframe.hull,
      maxHealth: deployedAirframe.hull,
      shield: deployedAirframe.shield ?? 0,
      maxShield: deployedAirframe.shield ?? 0,
      kills: 0,
      score: 0,
      isDead: false,
      respawnCountdown: 0,
      hitMarker: false,
      playerDamageFlash: false,
      damageEvent: null,
      radarEnemies: [],
      ammo: deployedAirframe.weapon.magSize,
      maxAmmo: deployedAirframe.weapon.magSize,
      isReloading: false,
      reloadProgress: 0,
      secondaryAmmo: prev.secondaryMax ?? 3,
      secondaryReady: true,
      lockProgress: 0,
      activeReloadReady: false,
      muzzleBonus: 1,
      ability: null,
    }));
    transitionAppState(APP_STATES.PLAYING);
  };

  /**
   * DEV tools: launch a campaign level directly, from the menu or over a live
   * run. The new run id remounts GameSession, so no wave, timer or manager
   * survives the jump.
   */
  const handleDevLevelJump = (level) => {
    if (!devMode) return;
    const next = Math.min(LEVELS_PER_MAP, Math.max(1, Math.round(Number(level) || 1)));
    setDevOpen(false);
    handleDeploy('campaign', next);
    setToast(`DEV: campaign level ${next}`);
  };

  /**
   * Launch the daily. The attempt is spent before the world is built, so an
   * abandoned run still counts: that is the point of one attempt.
   */
  const handleDeployDaily = async () => {
    if (appStateRef.current !== APP_STATES.MENU && appStateRef.current !== APP_STATES.HANGAR) {
      return;
    }
    const started = await daily.start();
    if (!started.ok) {
      setToast(
        started.error === 'DAILY_USED'
          ? 'Daily attempt already used today'
          : 'Daily attempt unavailable'
      );
      daily.refresh();
      return;
    }
    const plan = dailyPlan();
    const map = MAPS.find((item) => item.id === plan.mapId) ?? MAPS[0];
    handleDeploy('campaign', plan.level, map, { daily: plan });
  };

  // Post the daily result once the debrief is on screen. The run result carries
  // the plan, so the board row is keyed by the day the run was launched on.
  useEffect(() => {
    const result = runResult;
    if (!result?.daily) return;
    const stamp = `${result.daily.dateKey}:${result.status}:${Math.round(result.time || 0)}`;
    if (dailySubmittedRef.current === stamp) return;
    dailySubmittedRef.current = stamp;
    daily
      .submit({
        dateKey: result.daily.dateKey,
        time: result.time,
        kills: result.kills,
        cleared: result.status === 'COMPLETE',
        telemetry: result.telemetry,
      })
      .then((info) => {
        if (!info) return;
        setRunResult((prev) =>
          prev === result
            ? { ...prev, dailyRank: info.rank ?? null, dailySync: info.status }
            : prev
        );
      });
  }, [runResult, daily]);

  const handlePause = () => {
    if (appStateRef.current !== APP_STATES.PLAYING) return;
    transitionAppState(APP_STATES.PAUSED);
  };

  const handleResume = () => {
    if (appStateRef.current !== APP_STATES.PAUSED) return;
    transitionAppState(APP_STATES.PLAYING);
  };

  const handleRestartRun = () => {
    const current = runRef.current;
    if (!current || current.mode === 'battleRoyale') return;
    if (current.daily) {
      setToast('Daily attempt already used');
      return;
    }
    handleDeploy(current.mode, current.level, null, { perk: current.perk ?? '' });
  };

  // Leaving a run is always a teardown: the GameSession unmounts, disposing the
  // world, and the home screen is a fresh menu rather than a live backdrop.
  const handleAbandon = () => {
    if (runRef.current?.mode === 'battleRoyale') battleRoyale.leaveRoom();
    runRef.current = null;
    setRun(null);
    // Back in the menu the airframe is the garage build again, not last
    // mission's perk.
    setRunPerk('');
    setCampaignState(null);
    setRunResult(null);
    setHomeTab('DEPLOY');
    transitionAppState(APP_STATES.MENU);
  };

  // A level clear/fail ends the mission on its own debrief screen. The world is
  // already unmounted by GAME_OVER; next and retry create a brand-new one.
  const handleResultNext = () => {
    if (!runResult?.nextLevel) return;
    handleDeploy('campaign', runResult.nextLevel);
  };
  const handleResultRetry = () => {
    if (!runResult) return;
    // A daily is one attempt by definition: retry would be a second run.
    if (runResult.daily) {
      setToast('Daily attempt already used');
      return;
    }
    handleDeploy(
      runResult.race ? 'race' : runResult.endless ? 'endless' : 'campaign',
      runResult.level ?? 1,
      null,
      { perk: runResult.perk ?? '' }
    );
  };
  // A Sky Collapse debrief does not disband the room: the pilot goes back to
  // the lobby still linked, so the host can launch the next drop for the same
  // code. Leaving a campaign run or abandoning a live match still tears down.
  const handleResultCommand = () => {
    if (runResult?.mode === 'battleRoyale' && battleRoyale.room) {
      battleRoyale.backToRoom();
      runRef.current = null;
      setRun(null);
      setCampaignState(null);
      setRunResult(null);
      handleHomeTab('ROYALE');
      return;
    }
    handleAbandon();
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
    appStateRef.current === APP_STATES.PLAYING || appStateRef.current === APP_STATES.PAUSED;
  const handleEquip = (droneId) => {
    if (inLiveCampaign()) return;
    setProfile(equipDrone(profileRef.current, droneId));
  };
  const handleSelectMap = (map) => {
    // Map choice belongs to the menu. A live mission must be abandoned first.
    if (inLiveCampaign()) return;
    if (!isMapUnlocked(profileRef.current, map.id, devMode)) {
      const previous = mapUnlockRequirement(profileRef.current, map.id, devMode);
      setToast(
        previous
          ? `Clear ${previous.label} to unlock ${map.name}`
          : `Complete the previous operation to unlock ${map.name}`
      );
      return;
    }
    setSelectedMap(map);
  };
  // A profile switch, reset or logout can leave the menu pointing at an arena
  // the new save has not unlocked yet. Fall back to the opening operation (a
  // live room is exempt because its host owns the arena choice).
  useEffect(() => {
    if (battleRoyale.match) return;
    if (isMapUnlocked(profile, selectedMap.id, devMode)) return;
    setSelectedMap(MAPS[0]);
  }, [profile, devMode, selectedMap.id, battleRoyale.match]);

  // A relay start is authoritative: every client in the room receives the
  // same roster/spawn packet, then this shell mounts one Battle Royale world.
  useEffect(() => {
    const match = battleRoyale.match;
    if (!match || brMatchConsumedRef.current === match.matchId) return;
    brMatchConsumedRef.current = match.matchId;
    const map = MAPS.find((item) => item.id === match.room.mapId) ?? MAPS[0];
    handleDeploy('battleRoyale', 1, map);
  }, [battleRoyale.match]);

  // The relay declares the winner after the last elimination. Bank the payout
  // here while the live session is still mounted, then hand off to the result
  // screen; GameSession unmounts on GAME_OVER and disposes the world.
  useEffect(() => {
    const end = battleRoyale.matchEnd;
    if (!end || runRef.current?.mode !== 'battleRoyale') return;
    if (brEndConsumedRef.current === end) return;
    brEndConsumedRef.current = end;

    // Duo Survival pays per wave and per drone, not per placement: the room
    // sends one end packet for both outcomes, and `outcome` says which.
    if (end.coop) {
      const self = end.standings.find((pilot) => pilot.id === battleRoyale.selfId);
      const cleared = end.outcome === 'CLEAR';
      const kills = self?.kills ?? 0;
      const wave = end.wave ?? 0;
      const waveBonus = wave * 120;
      const killBonus = kills * 25;
      const clearBonus = cleared ? 600 : 0;
      const reward = waveBonus + killBonus + clearBonus;
      const nextProfile = {
        ...profileRef.current,
        scrap: profileRef.current.scrap + reward,
        stats: {
          ...profileRef.current.stats,
          runs: (profileRef.current.stats?.runs ?? 0) + 1,
        },
      };
      grant(nextProfile);
      setRunResult({
        mode: 'battleRoyale',
        coop: true,
        status: cleared ? 'COMPLETE' : 'FAILED',
        won: cleared,
        outcome: end.outcome,
        wave,
        waves: end.waves ?? 0,
        hostilesDown: end.hostilesDown ?? 0,
        kills,
        reward,
        waveBonus,
        killBonus,
        clearBonus,
        weapon: weaponFor(self?.rigTier ?? 0).label,
        moduleLabel: modulesLabel(self?.modules),
        time: end.elapsed,
        mapId: battleRoyale.match?.room?.mapId ?? selectedMap.id,
        roomCode: battleRoyale.match?.room?.code ?? '',
        callsigns: end.standings.map((pilot) => pilot.callsign),
      });
      transitionAppState(APP_STATES.GAME_OVER);
      return;
    }

    const self = end.standings.find((pilot) => pilot.id === battleRoyale.selfId);
    const placement = self
      ? end.standings.findIndex((pilot) => pilot.id === battleRoyale.selfId) + 1
      : end.standings.length;
    const won = end.winner?.id === battleRoyale.selfId;
    const kills = self?.kills ?? 0;
    // Debrief salvage, itemised the way the result screen prints it: placement,
    // confirmed kills, and a clean-run bonus for never touching storm damage.
    const placementBonus = won ? 750 : Math.max(40, (end.standings.length - placement + 1) * 40);
    const killBonus = kills * 25;
    const cleanRun = self?.clean !== false;
    const stormBonus = cleanRun ? 200 : 0;
    const reward = placementBonus + killBonus + stormBonus;
    // A win without ever touching the storm is the one title this mode awards.
    const earnedTitle = won && cleanRun ? 'STRATOSPHERIC GHOST' : null;
    const knownTitles = Array.isArray(profileRef.current.titles) ? profileRef.current.titles : [];
    const titleUnlocked = earnedTitle && !knownTitles.includes(earnedTitle) ? earnedTitle : null;
    const titles = titleUnlocked ? [...knownTitles, titleUnlocked] : knownTitles;
    const nextProfile = {
      ...profileRef.current,
      scrap: profileRef.current.scrap + reward,
      titles,
      title: titleUnlocked ?? profileRef.current.title ?? '',
      stats: {
        ...profileRef.current.stats,
        // Individual kills were already banked by the flight loop as the relay
        // snapshots arrived; only the mission counter belongs here.
        runs: (profileRef.current.stats?.runs ?? 0) + 1,
      },
    };
    grant(nextProfile);
    setRunResult({
      mode: 'battleRoyale',
      status: won ? 'COMPLETE' : 'FAILED',
      won,
      placement,
      total: end.standings.length,
      kills,
      reward,
      placementBonus,
      killBonus,
      stormBonus,
      // The debrief prints the airframe the pilot actually finished in, so a
      // mixed build reads back as a build instead of a rank number.
      weapon: weaponFor(self?.rigTier ?? 0).label,
      moduleLabel: modulesLabel(self?.modules),
      titleUnlocked,
      time: end.elapsed,
      mapId: battleRoyale.match?.room?.mapId ?? selectedMap.id,
      winnerCallsign: end.winner?.callsign ?? 'NO SURVIVOR',
      winnerId: end.winner?.id ?? null,
      roomCode: battleRoyale.match?.room?.code ?? '',
    });
    transitionAppState(APP_STATES.GAME_OVER);
  }, [battleRoyale.matchEnd, battleRoyale.selfId, grant, transitionAppState, selectedMap.id]);

  const handleReset = () => {
    if (devMode) {
      const fresh = createDevProfile(profileRef.current);
      profileRef.current = fresh;
      setProfile(fresh);
      setRunResult(null);
      setToast('DEV profile restored');
      return;
    }
    const fresh = clearProfile();
    clearGuestProfile();
    profileRef.current = fresh;
    setProfile(fresh);
    setSelectedMap(MAPS[0]);
    setRunResult(null);
    if (authUser) flushProfileSync(fresh);
  };

  return {
    containerRef,
    profile,
    profileRef,
    appState,
    appStateRef,
    homeTab,
    handleHomeTab,
    mode,
    modeRef,
    run,
    runRef,
    campaignState,
    setCampaignState,
    runResult,
    setRunResult,
    setAppState: transitionAppState,
    toast,
    settings,
    settingsRef,
    updateSettings,
    updateBinding,
    resetBindings,
    selectGraphicsPreset,
    handleExportProfile,
    handleImportProfile,
    authUser,
    devMode,
    devOpen,
    devInvulnerable,
    devTimeScale,
    devFreeCamera,
    devRef,
    handleDevOpen,
    handleDevClose,
    handleDevToggleInvulnerable,
    handleDevTimeScale,
    handleDevTopUp,
    handleDevSkipWave,
    handleDevSpawnBoss,
    handleDevTeleport,
    handleDevToggleFreeCamera,
    handleDevLevelJump,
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
    campaignLevelRef,
    cameraModeRef,
    toggleCamera,
    gameRef,
    grant,
    battleRoyale,
    daily,
    handleDeploy,
    handleDeployDaily,
    handlePause,
    handleResume,
    handleRestartRun,
    handleAbandon,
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
