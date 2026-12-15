import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Camera,
  Timer,
  Check,
  Cloud,
  Cog,
  Crosshair,
  Download,
  Eye,
  Gamepad2,
  Gauge,
  HardDrive,
  Layers,
  Lock,
  LogOut,
  Monitor,
  Paintbrush,
  Palette,
  Play,
  Radio,
  Rocket,
  RotateCcw,
  Settings,
  Shield,
  ShoppingCart,
  Skull,
  Trophy,
  Upload,
  UserRound,
  Users,
  Volume2,
  Wrench,
  Zap,
} from 'lucide-react';
import { ACHIEVEMENTS } from '../game/profile';
import { LEVELS_PER_MAP } from '../game/CampaignRun';
import {
  ACT_LABELS,
  CAMPAIGN_ROUTE,
  campaignProgress,
  isMapUnlocked,
  mapUnlockRequirement,
} from '../game/campaignTimeline';
import { getAirframeBars } from '../config/dronesConfig';
import { SCRAP_EARN, airframeUnlockLabel, airframeUnlocked } from '../game/airframes';
import { secondaryModesFor, secondarySummary } from '../game/secondaryWeapons';
import { offerPerks } from '../game/perks';
import { BINDING_ACTIONS, DEFAULT_BINDINGS, formatBinding } from '../game/settings';
import {
  applyUpgrades,
  MAX_UPGRADE_LEVEL,
  SKINS,
  UPGRADE_MODULES,
  upgradeCost,
} from '../game/upgrades';
import MissionBriefing from './narrative/MissionBriefing';
import IntelDossierTab from './narrative/IntelDossierTab';
import BattleRoyaleLobby from './BattleRoyaleLobby';

const TABS = [
  { id: 'DEPLOY', label: 'Launch', icon: Play },
  { id: 'ROYALE', label: 'Royale', icon: Users },
  { id: 'SHOP', label: 'Shop', icon: ShoppingCart },
  { id: 'GARAGE', label: 'Garage', icon: Wrench },
  { id: 'INTEL', label: 'Intel', icon: Radio },
  { id: 'ACHIEVEMENTS', label: 'Awards', icon: Trophy },
  { id: 'SETTINGS', label: 'Settings', icon: Settings },
];

const SETTINGS_SECTIONS = [
  { id: 'CONTROLS', label: 'Controls', icon: Gamepad2 },
  { id: 'GRAPHICS', label: 'Graphics', icon: Monitor },
  { id: 'CAMERA', label: 'Camera', icon: Camera },
  { id: 'AUDIO', label: 'Audio', icon: Volume2 },
  { id: 'HUD', label: 'HUD & Access', icon: Eye },
  { id: 'DATA', label: 'Data', icon: HardDrive },
];

const BINDING_GROUPS = ['Flight', 'Combat', 'Systems'];

const MODULE_ICONS = { plating: Shield, weapons: Crosshair, motors: Gauge, ordnance: Rocket };
const SECONDARY_ICONS = { micro: Crosshair, swarm: Crosshair, torpedo: Rocket, emp: Zap, flak: Skull };

const SYNC_COPY = {
  idle: 'LINKED',
  pending: 'QUEUED',
  syncing: 'SYNCING',
  synced: 'SYNCED',
  error: 'OFFLINE',
};

function syncTone(status) {
  if (status === 'synced') return 'text-emerald-300';
  if (status === 'error') return 'text-red-400';
  if (status === 'idle') return 'text-cyan-300';
  return 'text-amber-300';
}

function formatRunTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function StatBar({ label, value, icon: Icon, tone, bar }) {
  return (
    <div className="flex items-center gap-2">
      <Icon className={`h-3 w-3 shrink-0 ${tone}`} />
      <span className="w-14 shrink-0 font-mono text-[9px] uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
        <span
          className={`block h-full rounded-full ${bar}`}
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        />
      </span>
      <span className="hud-num w-6 text-right font-mono text-[9px] font-bold text-slate-400">
        {Math.round(value)}
      </span>
    </div>
  );
}

function AirframeStats({ drone }) {
  const bars = getAirframeBars(drone);
  return (
    <div className="space-y-1.5">
      <StatBar label="Speed" value={bars.speed} icon={Gauge} tone="text-cyan-400" bar="bg-cyan-400" />
      <StatBar label="Armor" value={bars.armor} icon={Shield} tone="text-blue-400" bar="bg-blue-400" />
      <StatBar label="Firepower" value={bars.firepower} icon={Crosshair} tone="text-amber-400" bar="bg-amber-400" />
      <StatBar label="Agility" value={bars.agility} icon={Crosshair} tone="text-pink-400" bar="bg-pink-400" />
    </div>
  );
}

function DroneCard({ drone, profile, onBuy, onEquip }) {
  const owned = profile.owned.includes(drone.id);
  const equipped = profile.equipped === drone.id;
  const unlocked = airframeUnlocked(profile, drone);
  const affordable = profile.scrap >= drone.cost;

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-3 transition-colors ${
        equipped
          ? 'border-cyan-500/60 bg-cyan-500/5'
          : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-slate-500">
              {drone.tier}
            </span>
            <span className="max-w-[150px] truncate rounded bg-slate-800/80 px-1 py-px font-mono text-[8px] uppercase tracking-wider text-cyan-300">
              {drone.class}
            </span>
          </div>
          <h3 className="truncate text-[13px] font-bold text-slate-100">{drone.name}</h3>
        </div>
        <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] font-bold text-amber-300">
          <Cog className="h-3 w-3" />
          {drone.cost === 0 ? 'FREE' : drone.cost.toLocaleString()}
        </span>
      </div>

      <p className="text-[10px] leading-relaxed text-slate-400">{drone.description}</p>

      {!unlocked && (
        <div className="flex items-center gap-1.5 rounded-md border border-amber-500/25 bg-amber-500/[0.07] px-2 py-1.5 font-mono text-[8px] font-bold uppercase tracking-wider text-amber-300">
          <Lock className="h-3 w-3 shrink-0" />
          Clear {airframeUnlockLabel(drone)} to unlock
        </div>
      )}

      <div className="rounded-md border border-cyan-500/20 bg-cyan-500/5 px-2 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1 font-mono text-[8px] font-bold uppercase tracking-wider text-cyan-300">
            <Zap className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{drone.ability.name}</span>
          </span>
          <span className="shrink-0 font-mono text-[8px] uppercase tracking-wider text-slate-500">
            {drone.ability.cooldown}s cd · F
          </span>
        </div>
        <div className="mt-0.5 text-[9px] leading-snug text-slate-400">
          {drone.ability.description}
        </div>
      </div>

      {drone.passive?.wired && (
        <div className="rounded-md border border-slate-700/60 bg-slate-900/40 px-2 py-1.5">
          <div className="font-mono text-[8px] font-bold uppercase tracking-wider text-slate-400">
            Passive · {drone.passive.name}
          </div>
          <div className="mt-0.5 text-[9px] leading-snug text-slate-500">
            {drone.passive.description}
          </div>
        </div>
      )}

      <AirframeStats drone={drone} />

      <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2">
        <span className="min-w-0 truncate font-mono text-[9px] uppercase tracking-wider text-slate-500">
          {drone.weapon.name} · {drone.weapon.damage} dmg
        </span>
        {owned ? (
          <button
            type="button"
            onClick={() => onEquip(drone.id)}
            disabled={equipped || !unlocked}
            className={`shrink-0 rounded-md px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
              equipped
                ? 'bg-cyan-500/20 text-cyan-300'
                : unlocked
                  ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  : 'cursor-not-allowed bg-slate-800 text-slate-500'
            }`}
          >
            {equipped ? 'Equipped' : unlocked ? 'Equip' : 'Locked'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onBuy(drone)}
            disabled={!affordable || !unlocked}
            className={`flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
              !unlocked
                ? 'cursor-not-allowed bg-slate-800 text-slate-500'
                : affordable
                  ? 'bg-amber-400 text-gray-950 hover:bg-amber-300'
                  : 'cursor-not-allowed bg-slate-800 text-slate-500'
            }`}
          >
            {!unlocked ? (
              <Lock className="h-3 w-3" />
            ) : affordable ? (
              <ShoppingCart className="h-3 w-3" />
            ) : (
              <Lock className="h-3 w-3" />
            )}
            {!unlocked ? 'Locked' : 'Buy'}
          </button>
        )}
      </div>
    </div>
  );
}

function SettingRow({ label, hint, children, stacked = false }) {
  return (
    <div
      className={`border-b border-slate-800/70 py-2.5 last:border-b-0 ${
        stacked ? 'space-y-2' : 'flex flex-wrap items-center justify-between gap-2'
      }`}
    >
      <div className="min-w-0">
        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-300">{label}</div>
        {hint && <div className="mt-0.5 text-[9px] leading-snug text-slate-600">{hint}</div>}
      </div>
      <div className={stacked ? 'w-full min-w-0' : 'shrink-0'}>{children}</div>
    </div>
  );
}

function Segmented({ value, options, onChange }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((option) => {
        const item = typeof option === 'object' ? option : { value: option, label: String(option) };
        const active = value === item.value;
        return (
          <button
            key={String(item.value)}
            type="button"
            onClick={() => onChange(item.value)}
            className={`rounded border px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
              active
                ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-900/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function Toggle({ value, onChange }) {
  return (
    <Segmented
      value={value ? 'on' : 'off'}
      options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]}
      onChange={(next) => onChange(next === 'on')}
    />
  );
}

function RangeSetting({ label, hint, value, min, max, step, onChange, format }) {
  return (
    <SettingRow label={label} hint={hint} stacked>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-slate-700 accent-cyan-400"
        />
        <span className="w-12 text-right font-mono text-[10px] font-bold text-cyan-200">
          {format ? format(value) : value}
        </span>
      </div>
    </SettingRow>
  );
}

function SettingsSection({ title, subtitle, children }) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-cyan-500/20 pb-2">
        <h2 className="font-mono text-[11px] font-black uppercase tracking-[0.18em] text-cyan-300">
          <span className="mr-1.5 text-cyan-500/50">//</span>{title}
        </h2>
        {subtitle && <span className="font-mono text-[8px] uppercase tracking-wider text-slate-600">{subtitle}</span>}
      </div>
      <div className="mt-1">{children}</div>
    </section>
  );
}

export default function HomeScreen({
  profile,
  drones,
  maps,
  selectedMap,
  onSelectMap,
  onDeploy,
  onBuy,
  onEquip,
  onUpgrade,
  onBuySkin,
  onEquipSkin,
  onReset,
  authUser = null,
  syncStatus = 'idle',
  onOpenAuth,
  onLogout,
  onOpenDevTools,
  settings = {},
  onUpdateSettings,
  onUpdateBinding,
  onResetBindings,
  onApplyGraphicsPreset,
  onExportProfile,
  onImportProfile,
  defaultMode = 'campaign',
  tab = 'DEPLOY',
  onTabChange,
  battleRoyale = null,
  onBattleRoyaleCreate,
  onBattleRoyaleJoin,
  onBattleRoyaleLeave,
  onBattleRoyaleStart,
  daily = null,
  onDeployDaily,
}) {
  const [mode, setMode] = useState(defaultMode);
  const [briefingLevel, setBriefingLevel] = useState(null);
  const [perkChoice, setPerkChoice] = useState('');
  const [settingsSection, setSettingsSection] = useState('CONTROLS');
  const [listening, setListening] = useState(null);
  const [resetText, setResetText] = useState('');

  // Key capture runs in the capture phase and stops the game's own window
  // listener, so rebinding Space or Shift never fires a weapon or boost.
  useEffect(() => {
    if (!listening) return undefined;
    const onKeyDown = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.code === 'Escape') {
        setListening(null);
        return;
      }
      if (event.repeat) return;
      if (event.code === 'Backspace' || event.code === 'Delete') {
        onUpdateBinding(listening, '');
        setListening(null);
        return;
      }
      onUpdateBinding(listening, event.code);
      setListening(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [listening, onUpdateBinding]);

  const unlockedLevel = Math.min(
    LEVELS_PER_MAP,
    (profile.campaign[selectedMap.id] ?? 0) + 1
  );
  const equipped = profile.owned.includes(profile.equipped) ? profile.equipped : profile.owned[0];
  const devAccess = Boolean(authUser?.dev);
  const clearedArenas = CAMPAIGN_ROUTE.filter(
    ({ map }) => campaignProgress(profile, map.id) >= LEVELS_PER_MAP
  ).length;
  const equippedDrone = drones.find((drone) => drone.id === equipped) ?? drones[0];
  const equippedAirframe = applyUpgrades(equippedDrone, profile.upgrades?.[equippedDrone.id]);
  const bestEndless = profile.records?.endless?.[selectedMap.id] ?? null;
  const dailyPlanInfo = daily?.plan ?? null;
  const dailyUsed = Boolean(daily?.used);
  const briefingPerks = briefingLevel ? offerPerks(selectedMap.id, briefingLevel) : [];
  const bestRace = profile.records?.race?.[selectedMap.id] ?? null;
  const openBriefing = (level) => {
    // A fresh offer per mission: the first perk is the default, so a pilot who
    // does not care about the choice still deploys with a bonus.
    setPerkChoice(offerPerks(selectedMap.id, level)[0]?.id ?? '');
    setBriefingLevel(level);
  };
  const bindings = settings.bindings ?? DEFAULT_BINDINGS;
  // Any individual graphics change leaves the named preset; the screen shows
  // "Custom" until the player picks a bundle again.
  // Touching one knob means the player is tuning by hand: stop auto-detecting
  // on the next load, or their custom bundle would be overwritten.
  const setGraphic = (patch) =>
    onUpdateSettings({ ...patch, graphicsPreset: 'custom', autoQuality: false });

  return (
    <div className="absolute inset-0 z-50 overflow-y-auto bg-slate-950/95 backdrop-blur-md">
      <div className="mx-auto flex min-h-full w-full flex-col px-4 py-4 sm:px-6 lg:px-8 lg:py-6">
        <header className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-[0.32em] text-cyan-400">
              Drone Combat
            </div>
            <h1 className="mt-0.5 font-display text-2xl font-black tracking-tight text-slate-100">
              Vector³
            </h1>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {authUser ? (
              <div className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-2.5 py-1.5">
                <UserRound className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                <span className="max-w-[104px] truncate font-mono text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                  {authUser.username}
                </span>
                {authUser.dev ? (
                  <button
                    type="button"
                    onClick={onOpenDevTools}
                    title="Open DEV tools"
                    className="rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[8px] font-black uppercase tracking-wider text-amber-300 transition-colors hover:border-amber-300/70 hover:bg-amber-400/20"
                  >
                    DEV MODE
                  </button>
                ) : (
                  <span
                    className={`flex items-center gap-1 font-mono text-[8px] font-bold uppercase tracking-wider ${syncTone(syncStatus)}`}
                    title="Cloud save status"
                  >
                    <Cloud className="h-2.5 w-2.5" /> {SYNC_COPY[syncStatus] ?? 'LINKED'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  title="Log out of pilot account"
                  aria-label="Log out"
                  className="rounded border border-slate-700 p-1 text-slate-400 transition-colors hover:border-red-500/40 hover:text-red-300"
                >
                  <LogOut className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="flex items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-left transition-colors hover:border-cyan-400 hover:bg-cyan-500/15"
              >
                <UserRound className="h-4 w-4 shrink-0 text-cyan-300" />
                <span className="flex flex-col leading-tight">
                  <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-slate-200">
                    Guest pilot
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-wider text-cyan-300">
                    Create account to sync
                  </span>
                </span>
                <span className="ml-1 rounded bg-cyan-500 px-1.5 py-0.5 font-mono text-[8px] font-black uppercase tracking-wider text-gray-950">
                  Sign up
                </span>
              </button>
            )}
            <span className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 font-mono text-sm font-bold text-amber-300">
              <Cog className="h-4 w-4" />
              {profile.scrap.toLocaleString()}
            </span>
          </div>
        </header>

        {authUser?.dev && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] px-3 py-2 font-mono text-[9px] uppercase tracking-[0.14em] text-amber-200/90">
            <span className="font-black text-amber-300">Dev mode</span>
            <span>Unlimited Scrap</span>
            <span>All airframes · modules · paints</span>
            <span>All operations + intel</span>
            <span className="ml-auto text-amber-200/50">Local only · no cloud sync</span>
            <button
              type="button"
              onClick={onOpenDevTools}
              className="rounded border border-amber-300/40 bg-amber-300/10 px-2 py-0.5 font-mono text-[8px] font-black uppercase tracking-wider text-amber-200 transition-colors hover:border-amber-200/70 hover:bg-amber-300/20"
            >
              Dev tools
            </button>
          </div>
        )}

        {!authUser && (
          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3 sm:flex-row sm:items-center">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10">
              <UserRound className="h-4 w-4 text-cyan-300" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-300">
                Playing as guest
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                Your Scrap and campaign progress are saved only in this browser. Create a free
                callsign to back them up and sync across devices.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAuth}
              className="shrink-0 rounded-lg bg-cyan-500 px-3 py-2 font-mono text-[9px] font-black uppercase tracking-wider text-gray-950 transition-colors hover:bg-cyan-400"
            >
              Create account / Sign in
            </button>
          </div>
        )}

        <nav className="mt-4 flex gap-1 rounded-lg border border-slate-800 bg-slate-950/60 p-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange?.(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-2 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
                tab === id ? 'bg-cyan-500 text-gray-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </nav>

        {tab === 'DEPLOY' && (
          <div className="mt-5 grid flex-1 gap-5 lg:grid-cols-[1.15fr_1fr]">
            <section className="space-y-3">
              <h2 className="hud-label">Mode</h2>

              <button
                type="button"
                onClick={() => setMode('campaign')}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  mode === 'campaign'
                    ? 'border-cyan-500/60 bg-cyan-500/5'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-100">
                    <Layers className="h-4 w-4 text-cyan-400" /> Campaign
                  </span>
                  {mode === 'campaign' && <Check className="h-4 w-4 text-cyan-400" />}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  Five levels per arena. Clear the wave quota, then land on the beacon to extract.
                  Each level raises hostile hull, speed and fire rate, and pays{' '}
                  {SCRAP_EARN.missionMin.toLocaleString()}–{SCRAP_EARN.missionMax.toLocaleString()} Scrap.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMode('endless')}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  mode === 'endless'
                    ? 'border-cyan-500/60 bg-cyan-500/5'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-100">
                    <Zap className="h-4 w-4 text-cyan-400" /> Endless
                  </span>
                  {mode === 'endless' && <Check className="h-4 w-4 text-cyan-400" />}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  Survival waves that never stop growing. Every second wave adds a hostile and more
                  hull; Scrap accrues per kill until your third airframe goes down.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMode('daily')}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  mode === 'daily'
                    ? 'border-cyan-500/60 bg-cyan-500/5'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-100">
                    <CalendarClock className="h-4 w-4 text-cyan-400" /> Daily challenge
                  </span>
                  {mode === 'daily' && <Check className="h-4 w-4 text-cyan-400" />}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  One attempt on today's arena and level. Every pilot flies the same seed, and
                  the fastest clear takes the day's board.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMode('race')}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  mode === 'race'
                    ? 'border-cyan-500/60 bg-cyan-500/5'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-100">
                    <Timer className="h-4 w-4 text-cyan-400" /> Time trial
                  </span>
                  {mode === 'race' && <Check className="h-4 w-4 text-cyan-400" />}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  Ten gates around {selectedMap.name}. No hostiles — only the clock.
                  {bestRace ? ` Best ${formatRunTime(bestRace.time)}.` : ''}
                </p>
              </button>

              {mode === 'daily' && dailyPlanInfo && (
                <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.06] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="hud-label">Daily · {dailyPlanInfo.dateKey}</span>
                    <span className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
                      {daily?.boardStatus === 'ready'
                        ? 'Board live'
                        : daily?.boardStatus === 'offline'
                          ? 'Board offline'
                          : 'Local'}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold text-slate-100">{dailyPlanInfo.mapName}</span>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-cyan-300">
                      Level {dailyPlanInfo.level}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                    Same arena, same level, same clock for every pilot. A clear pays the mission
                    reward; no campaign progress is written.
                  </p>
                  <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2 font-mono text-[9px] uppercase tracking-wider">
                    {dailyUsed ? (
                      <span className="text-amber-300">
                        Attempt used
                        {daily?.best
                          ? ` · ${daily.best.cleared ? formatRunTime(daily.best.time) : 'failed'}`
                          : ''}
                      </span>
                    ) : (
                      <span className="text-emerald-300">Attempt ready</span>
                    )}
                    {daily?.best?.cleared && (
                      <span className="ml-2 text-cyan-300">· {daily.best.kills} kills</span>
                    )}
                  </div>
                  {daily?.board?.length > 0 && (
                    <ol className="mt-2 space-y-0.5">
                      {daily.board.slice(0, 3).map((row, index) => (
                        <li
                          key={`${row.username}-${index}`}
                          className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-wider text-slate-400"
                        >
                          <span className="truncate">
                            #{index + 1} {row.username}
                          </span>
                          <span className="shrink-0 text-cyan-300">{formatRunTime(row.time)}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              {mode === 'endless' && bestEndless && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2 font-mono text-[9px] uppercase tracking-wider text-slate-400">
                  Best survival{' '}
                  <span className="font-bold text-cyan-300">
                    {formatRunTime(bestEndless.time)}
                  </span>{' '}
                  · {bestEndless.kills} kills
                </div>
              )}

              {mode === 'campaign' && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="hud-label">Level · {selectedMap.name}</span>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
                      Best {profile.campaign[selectedMap.id] ?? 0}/{LEVELS_PER_MAP}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-5 gap-1.5">
                    {Array.from({ length: LEVELS_PER_MAP }, (_, i) => i + 1).map((level) => {
                      const locked = level > unlockedLevel;
                      const best = profile.records?.campaign?.[selectedMap.id]?.[level];
                      return (
                        <button
                          key={level}
                          type="button"
                          disabled={locked}
                          title={best ? `${best.kills} kills` : undefined}
                          onClick={() => openBriefing(level)}
                          className={`flex flex-col items-center gap-0.5 rounded-lg border py-2 transition-colors ${
                            locked
                              ? 'cursor-not-allowed border-slate-800 bg-slate-900/40 text-slate-600'
                              : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
                          }`}
                        >
                          {locked ? (
                            <Lock className="h-3 w-3" />
                          ) : (
                            <span className="flex items-center gap-1">
                              <span className="hud-num text-sm font-black">{level}</span>
                              {level === LEVELS_PER_MAP && <Skull className="h-2.5 w-2.5 text-amber-300" />}
                            </span>
                          )}
                          <span className="font-mono text-[8px] uppercase tracking-wider">
                            {locked
                              ? 'Locked'
                              : best
                                ? formatRunTime(best.time)
                                : level === LEVELS_PER_MAP
                                  ? 'Boss'
                                  : 'Launch'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={mode === 'daily' && (dailyUsed || daily?.boardStatus === 'loading')}
                onClick={() => {
                  if (mode === 'daily') onDeployDaily?.();
                  else if (mode === 'race') onDeploy('race', 1);
                  else if (mode === 'campaign') openBriefing(unlockedLevel);
                  else onDeploy('endless', unlockedLevel);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 py-3 font-mono text-xs font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                <Play className="h-4 w-4" />
                {mode === 'daily'
                  ? dailyUsed
                    ? 'Attempt used today'
                    : 'Launch daily'
                  : mode === 'race'
                    ? 'Start time trial'
                    : mode === 'campaign'
                      ? 'Launch'
                      : 'Start survival'}
              </button>
            </section>

            <section className="space-y-3">
              <div className="flex items-end justify-between gap-2">
                <h2 className="hud-label">Campaign Timeline</h2>
                <span className="font-mono text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  {clearedArenas}/{CAMPAIGN_ROUTE.length} operations cleared
                </span>
              </div>
              <div className="hud-scroll max-h-[378px] space-y-1 overflow-y-auto pr-1">
                {CAMPAIGN_ROUTE.map(({ chapter, map }, timelineIndex) => {
                  const active = map.id === selectedMap.id;
                  const unlocked = isMapUnlocked(profile, map.id, devAccess);
                  const progress = campaignProgress(profile, map.id);
                  const cleared = progress >= LEVELS_PER_MAP;
                  const previous = mapUnlockRequirement(profile, map.id, devAccess);
                  const startsAct =
                    timelineIndex === 0 ||
                    CAMPAIGN_ROUTE[timelineIndex - 1].chapter.act !== chapter.act;

                  return (
                    <React.Fragment key={map.id}>
                      {startsAct && (
                        <div className="flex items-center gap-2 pb-0.5 pt-2 first:pt-0">
                          <span className="h-px flex-1 bg-cyan-500/15" />
                          <span className="font-mono text-[7px] font-black uppercase tracking-[0.2em] text-cyan-400/70">
                            {ACT_LABELS[chapter.act]}
                          </span>
                          <span className="h-px flex-1 bg-cyan-500/15" />
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={!unlocked}
                        onClick={() => onSelectMap(map)}
                        className={`group relative flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          active
                            ? 'border-cyan-500/60 bg-cyan-500/[0.09]'
                            : cleared
                              ? 'border-emerald-500/25 bg-emerald-500/[0.04] hover:border-emerald-400/40'
                              : unlocked
                                ? 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                                : 'cursor-not-allowed border-slate-900 bg-slate-950/20 opacity-55'
                        }`}
                      >
                        <span
                          className={`relative z-10 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-[9px] font-black ${
                            cleared
                              ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                              : active
                                ? 'border-cyan-400 bg-cyan-500 text-gray-950'
                                : unlocked
                                  ? 'border-cyan-500/35 bg-slate-950 text-cyan-300'
                                  : 'border-slate-800 bg-slate-950 text-slate-600'
                          }`}
                        >
                          {cleared ? <Check className="h-3.5 w-3.5" /> : unlocked ? chapter.order : <Lock className="h-3 w-3" />}
                        </span>
                        {timelineIndex < CAMPAIGN_ROUTE.length - 1 && (
                          <span
                            className={`absolute bottom-[-5px] left-[23px] top-8 z-0 w-px ${
                              cleared ? 'bg-emerald-500/35' : 'bg-slate-800'
                            }`}
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-[9px] font-black uppercase tracking-[0.12em] text-slate-300">
                              {chapter.label}
                            </span>
                            <span
                              className={`shrink-0 font-mono text-[7px] font-bold uppercase tracking-wider ${
                                chapter.threat === 'TERMINAL' || chapter.threat === 'EXTREME'
                                  ? 'text-red-400'
                                  : chapter.threat === 'SEVERE' || chapter.threat === 'HIGH'
                                    ? 'text-amber-300'
                                    : 'text-slate-500'
                              }`}
                            >
                              {chapter.threat}
                            </span>
                          </span>
                          <span className="mt-0.5 flex items-center justify-between gap-2">
                            <span className="truncate text-[11px] font-bold text-slate-100">
                              {map.name}
                            </span>
                            <span className="shrink-0 font-mono text-[8px] uppercase tracking-wider text-slate-500">
                              {progress}/{LEVELS_PER_MAP}
                            </span>
                          </span>
                          <span className="mt-1 flex items-center gap-1">
                            {Array.from({ length: LEVELS_PER_MAP }, (_, level) => (
                              <span
                                key={level}
                                className={`h-1 flex-1 rounded-full ${
                                  level < progress
                                    ? 'bg-emerald-400/80'
                                    : level === progress && unlocked
                                      ? 'bg-cyan-400/60'
                                      : 'bg-slate-800'
                                }`}
                              />
                            ))}
                          </span>
                          {!unlocked && previous && (
                            <span className="mt-1 block truncate font-mono text-[7px] uppercase tracking-wider text-amber-300/70">
                              Locked · clear {previous.label}
                            </span>
                          )}
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                <div className="flex items-center justify-between">
                  <span className="hud-label">Airframe</span>
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onTabChange?.('GARAGE')}
                      className="font-mono text-[9px] uppercase tracking-wider text-cyan-400 hover:text-cyan-300"
                    >
                      Garage
                    </button>
                    <button
                      type="button"
                      onClick={() => onTabChange?.('SHOP')}
                      className="font-mono text-[9px] uppercase tracking-wider text-cyan-400 hover:text-cyan-300"
                    >
                      Change
                    </button>
                  </span>
                </div>
                {(() => {
                  const drone = drones.find((d) => d.id === equipped) ?? drones[0];
                  return (
                    <>
                      <div className="mt-1.5 text-[12px] font-bold text-slate-100">
                        {drone.name}
                      </div>
                      <div className="mt-1 flex items-center gap-1 font-mono text-[8px] uppercase tracking-wider text-cyan-300">
                        <Zap className="h-2.5 w-2.5" /> {drone.ability.name}
                      </div>
                      <div className="mt-2">
                        <AirframeStats drone={drone} />
                      </div>
                    </>
                  );
                })()}
              </div>
            </section>
          </div>
        )}

        {tab === 'ROYALE' && battleRoyale && (
          <BattleRoyaleLobby
            profile={profile}
            selectedMap={selectedMap}
            airframe={equippedAirframe}
            authUser={authUser}
            battleRoyale={battleRoyale}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onCreate={onBattleRoyaleCreate}
            onJoin={onBattleRoyaleJoin}
            onLeave={onBattleRoyaleLeave}
            onStart={onBattleRoyaleStart}
          />
        )}

        {tab === 'SHOP' && (
          <div className="mt-5 grid gap-3 md:grid-cols-2">
            {drones.map((drone) => (
              <DroneCard
                key={drone.id}
                drone={drone}
                profile={profile}
                onBuy={onBuy}
                onEquip={onEquip}
              />
            ))}
          </div>
        )}

        {tab === 'GARAGE' && (() => {
          const garageDrone = drones.find((drone) => drone.id === equipped) ?? drones[0];
          const levels = profile.upgrades?.[garageDrone.id] || {};
          const tuned = applyUpgrades(garageDrone, levels);
          // Read the rack from the tuned frame, so the card shows the Ordnance
          // Bay figures the trigger will actually use.
          const garageSecondaryModes = secondaryModesFor(tuned);
          const statValue = (frame, stat) => {
            if (stat === 'hull') return frame.hull;
            if (stat === 'damage') return frame.weapon.damage;
            if (stat === 'secondary') return `${Math.round((frame.ordnance?.damageScale ?? 1) * 100)}%`;
            return frame.maxThrust;
          };

          return (
            <div className="mt-5 grid gap-4 lg:grid-cols-[1.15fr_1fr]">
              <section className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-[8px] font-bold uppercase tracking-[0.16em] text-slate-500">
                      {garageDrone.tier} · {garageDrone.role}
                    </span>
                    <h2 className="text-sm font-bold text-slate-100">{garageDrone.name}</h2>
                  </div>
                  <span className="flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-cyan-300">
                    <Wrench className="h-3 w-3" /> Modules
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-slate-900/40 p-2">
                  {[
                    ['HULL', tuned.hull],
                    ['DMG', tuned.weapon.damage],
                    ['THRUST', tuned.maxThrust.toFixed(1)],
                  ].map(([label, value]) => (
                    <div key={label} className="text-center">
                      <div className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
                        {label}
                      </div>
                      <div className="hud-num text-sm font-black text-slate-100">{value}</div>
                    </div>
                  ))}
                </div>

                <div className="mt-3">
                  <AirframeStats drone={tuned} />
                </div>

                <div className="mt-3 space-y-2">
                  {UPGRADE_MODULES.map((module) => {
                    const Icon = MODULE_ICONS[module.id] ?? Wrench;
                    const level = levels[module.id] ?? 0;
                    const maxed = level >= MAX_UPGRADE_LEVEL;
                    const cost = upgradeCost(level);
                    const affordable = profile.scrap >= cost;
                    const next = maxed
                      ? null
                      : applyUpgrades(garageDrone, { ...levels, [module.id]: level + 1 });
                    return (
                      <div
                        key={module.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-[11px] font-bold text-slate-100">
                            <Icon className="h-3.5 w-3.5 text-cyan-400" />
                            {module.name}
                          </span>
                          <span className="flex gap-1">
                            {Array.from({ length: MAX_UPGRADE_LEVEL }, (_, i) => (
                              <span
                                key={i}
                                className={`h-1.5 w-4 rounded-full ${
                                  i < level ? 'bg-cyan-400' : 'bg-slate-800'
                                }`}
                              />
                            ))}
                          </span>
                        </div>
                        <div className="mt-1 flex items-end justify-between gap-2">
                          <div className="text-[9px] leading-snug text-slate-400">
                            {module.description}
                            <span className="ml-1 font-mono text-slate-300">
                              {statValue(tuned, module.stat)}
                              {next ? ` → ${statValue(next, module.stat)}` : ''}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onUpgrade(module.id)}
                            disabled={maxed || !affordable}
                            className={`flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
                              maxed
                                ? 'bg-cyan-500/20 text-cyan-300'
                                : affordable
                                  ? 'bg-amber-400 text-gray-950 hover:bg-amber-300'
                                  : 'cursor-not-allowed bg-slate-800 text-slate-500'
                            }`}
                          >
                            {maxed ? (
                              'MAX'
                            ) : (
                              <>
                                <Cog className="h-3 w-3" /> {cost}
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[9px] leading-relaxed text-slate-500">
                  Upgrades belong to this airframe and persist. Values update on the next rebuild,
                  so install before deploying.
                </p>
              </section>

              <section className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 hud-label">
                    <Palette className="h-3 w-3" /> Paint shop
                  </h2>
                  <span className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
                    All airframes
                  </span>
                </div>
                <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {SKINS.map((paint) => {
                    const owned = profile.skins.includes(paint.id);
                    const active = profile.skin === paint.id;
                    const affordable = profile.scrap >= paint.price;
                    return (
                      <div
                        key={paint.id}
                        className={`rounded-lg border p-2 transition-colors ${
                          active
                            ? 'border-cyan-500/60 bg-cyan-500/5'
                            : 'border-slate-800 bg-slate-950/60'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="h-5 w-5 shrink-0 rounded-full border border-white/20"
                            style={{ background: paint.color ?? garageDrone.color }}
                          />
                          <span className="min-w-0 flex-1 truncate text-[10px] font-bold text-slate-200">
                            {paint.name}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            owned ? onEquipSkin(paint.id) : onBuySkin(paint)
                          }
                          disabled={active || (!owned && !affordable)}
                          className={`mt-2 flex w-full items-center justify-center gap-1 rounded-md py-1 font-mono text-[8px] font-bold uppercase tracking-wider transition-colors ${
                            active
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : owned
                                ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                                : affordable
                                  ? 'bg-amber-400 text-gray-950 hover:bg-amber-300'
                                  : 'cursor-not-allowed bg-slate-800 text-slate-500'
                          }`}
                        >
                          {active ? (
                            'Applied'
                          ) : owned ? (
                            'Apply'
                          ) : (
                            <>
                              <Paintbrush className="h-2.5 w-2.5" /> {paint.price}
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[9px] leading-relaxed text-slate-500">
                  Paint is cosmetic and shared across your fleet. Factory livery keeps each
                  airframe's own colour.
                </p>
              </section>

              <section className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 hud-label">
                    <Crosshair className="h-3 w-3" /> Secondary Weapons
                  </h2>
                  <span className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
                    {garageDrone.name} · Q to fire ·{' '}
                    {garageSecondaryModes.map((_, i) => i + 1).join('/')} to swap
                  </span>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {garageSecondaryModes.map((mode) => {
                    const Icon = SECONDARY_ICONS[mode.id] ?? Crosshair;
                    return (
                      <article
                        key={mode.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-[11px] font-bold text-slate-100">
                            <Icon className="h-3.5 w-3.5 text-cyan-400" /> {mode.title}
                          </span>
                          <span className="shrink-0 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[7px] font-black uppercase tracking-[0.12em] text-slate-400">
                            {mode.tag}
                          </span>
                        </div>
                        <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                          {mode.description}
                        </p>
                        <div className="mt-2 grid grid-cols-3 gap-1 border-t border-slate-800 pt-2 text-center">
                          {[
                            ['AMMO', mode.ammo],
                            ['COOLDOWN', `${mode.cooldown}s`],
                            [
                              mode.kind === 'micro' ? 'LOCK' : 'RADIUS',
                              mode.kind === 'micro' ? `${mode.lockTime}s` : `${mode.radius}m`,
                            ],
                          ].map(([label, value]) => (
                            <div key={label}>
                              <div className="font-mono text-[7px] uppercase tracking-wider text-slate-500">
                                {label}
                              </div>
                              <div className="hud-num text-xs font-black text-slate-100">{value}</div>
                            </div>
                          ))}
                        </div>
                        <div className="mt-1.5 font-mono text-[8px] uppercase tracking-[0.1em] text-slate-500">
                          {secondarySummary(mode)}
                        </div>
                      </article>
                    );
                  })}
                </div>
                <p className="mt-2 text-[9px] leading-relaxed text-slate-500">
                  Each airframe carries its own hardpoint pair. Ammo refills on every new mission;
                  right-click fires the selected mode.
                </p>
              </section>
            </div>
          );
        })()}

        {tab === 'INTEL' && <IntelDossierTab profile={profile} maps={maps} />}

        {tab === 'ACHIEVEMENTS' && (
          <div className="mt-5 space-y-2">
            {ACHIEVEMENTS.map((achievement) => {
              const unlocked = Boolean(profile.achievements[achievement.id]);
              return (
                <div
                  key={achievement.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                    unlocked
                      ? 'border-emerald-500/30 bg-emerald-500/5'
                      : 'border-slate-800 bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                        unlocked ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      {unlocked ? <Check className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                    </span>
                    <div>
                      <div className="text-[12px] font-bold text-slate-100">{achievement.name}</div>
                      <div className="text-[10px] text-slate-400">{achievement.description}</div>
                    </div>
                  </div>
                  <span className="flex items-center gap-1 font-mono text-[11px] font-bold text-amber-300">
                    <Cog className="h-3 w-3" />
                    {achievement.reward}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'SETTINGS' && (
          <div className="mt-5 grid gap-4 lg:grid-cols-[180px_minmax(0,1fr)]">
            <nav className="self-start rounded-xl border border-slate-800 bg-slate-950/70 p-2 lg:sticky lg:top-4">
              <div className="px-2 pb-2 pt-1 font-mono text-[8px] font-black uppercase tracking-[0.2em] text-slate-600">
                // Settings
              </div>
              <div className="flex gap-1 overflow-x-auto lg:flex-col">
                {SETTINGS_SECTIONS.map((section) => {
                  const Icon = section.icon;
                  const active = settingsSection === section.id;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => setSettingsSection(section.id)}
                      className={`flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-2 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
                        active
                          ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                          : 'border-transparent text-slate-500 hover:bg-slate-900 hover:text-slate-300'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" /> {section.label}
                    </button>
                  );
                })}
              </div>
              <p className="hidden px-2 pb-1 pt-3 text-[8px] leading-relaxed text-slate-700 lg:block">
                Settings save automatically and are separate from your career save.
              </p>
            </nav>

            <div className="min-w-0 space-y-4">
              {settingsSection === 'CONTROLS' && (
                <>
                  <SettingsSection title="Flight Controls" subtitle="Feel & assist">
                    <SettingRow
                      label="Flight assist default"
                      hint="Applied at the start of every mission. G toggles it in flight."
                    >
                      <Segmented
                        value={settings.flightAssistDefault}
                        options={[
                          { value: 'STAB', label: 'STAB auto-level' },
                          { value: 'ACRO', label: 'ACRO angle-hold' },
                        ]}
                        onChange={(value) => onUpdateSettings({ flightAssistDefault: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Invert pitch" hint="Flight-sim style: up on the stick noses down.">
                      <Toggle value={settings.invertPitch} onChange={(value) => onUpdateSettings({ invertPitch: value })} />
                    </SettingRow>
                    <RangeSetting
                      label="Pitch sensitivity"
                      value={settings.pitchSensitivity}
                      min={1}
                      max={2.5}
                      step={0.05}
                      onChange={(value) => onUpdateSettings({ pitchSensitivity: value })}
                      format={(value) => `${value.toFixed(2)}x`}
                    />
                    <RangeSetting
                      label="Roll sensitivity"
                      value={settings.rollSensitivity}
                      min={1}
                      max={2.5}
                      step={0.05}
                      onChange={(value) => onUpdateSettings({ rollSensitivity: value })}
                      format={(value) => `${value.toFixed(2)}x`}
                    />
                    <RangeSetting
                      label="Yaw sensitivity"
                      value={settings.yawSensitivity}
                      min={1}
                      max={2.5}
                      step={0.05}
                      onChange={(value) => onUpdateSettings({ yawSensitivity: value })}
                      format={(value) => `${value.toFixed(2)}x`}
                    />
                  </SettingsSection>

                  <SettingsSection title="Keyboard Bindings" subtitle="Click a key, then press the replacement">
                    {/* Two columns on an ultrawide screen, so each row does not
                        stretch the full 1920 px between label and key. */}
                    <div className="grid gap-x-10 2xl:grid-cols-2">
                    {BINDING_GROUPS.map((group) => (
                      <div key={group} className="break-inside-avoid border-b border-slate-800/70 py-2">
                        <div className="mb-1 font-mono text-[8px] font-black uppercase tracking-[0.18em] text-slate-600">
                          {group}
                        </div>
                        {BINDING_ACTIONS.filter((action) => action.group === group).map((action) => (
                          <div key={action.id} className="flex items-center justify-between gap-3 py-0.5">
                            <span className="text-[10px] text-slate-400">{action.label}</span>
                            <button
                              type="button"
                              onClick={() => setListening(listening === action.id ? null : action.id)}
                              className={`min-w-[86px] rounded border px-2 py-0.5 font-mono text-[9px] font-bold tracking-wider transition-colors ${
                                listening === action.id
                                  ? 'animate-pulse border-amber-400/60 bg-amber-400/15 text-amber-200'
                                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/50'
                              }`}
                            >
                              {listening === action.id ? 'PRESS KEY…' : formatBinding(bindings[action.id])}
                            </button>
                          </div>
                        ))}
                      </div>
                    ))}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onResetBindings}
                        className="flex items-center gap-1 rounded border border-slate-700 px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-wider text-slate-300 hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3 w-3" /> Restore defaults
                      </button>
                      <span className="text-[8px] uppercase tracking-wider text-slate-600">
                        Backspace clears · Esc cancels · Mouse 1/2 fire
                      </span>
                    </div>
                  </SettingsSection>
                </>
              )}

              {settingsSection === 'GRAPHICS' && (
                <>
                  <SettingsSection title="Graphics Preset" subtitle="Auto, or one click per budget">
                    <SettingRow
                      label="Quality preset"
                      hint="Presets set every graphics option below. Auto picks one from this device's GPU and adapts resolution at runtime."
                    >
                      <Segmented
                        value={settings.autoQuality ? 'auto' : settings.graphicsPreset === 'custom' ? 'custom' : settings.graphicsPreset}
                        options={[
                          { value: 'auto', label: 'Auto' },
                          { value: 'low', label: 'Low' },
                          { value: 'medium', label: 'Medium' },
                          { value: 'high', label: 'High' },
                          { value: 'ultra', label: 'Ultra' },
                        ]}
                        onChange={onApplyGraphicsPreset}
                      />
                    </SettingRow>
                    {settings.autoQuality && (
                      <div className="rounded border border-cyan-500/25 bg-cyan-500/10 px-2 py-1 font-mono text-[8px] uppercase tracking-wider text-cyan-300">
                        Auto · this device runs the {settings.graphicsPreset} budget · resolution eases down only if frames run late
                      </div>
                    )}
                    {settings.graphicsPreset === 'custom' && (
                      <div className="rounded border border-amber-400/25 bg-amber-400/10 px-2 py-1 font-mono text-[8px] uppercase tracking-wider text-amber-300">
                        Custom profile — select a preset to reset the bundle
                      </div>
                    )}
                  </SettingsSection>

                  <SettingsSection title="Resolution & Shadows" subtitle="Most expensive knobs first">
                    <SettingRow label="Render resolution" hint="1x is the balanced default; Native uses the full display DPR.">
                      <Segmented
                        value={settings.renderScale}
                        options={[
                          { value: '0.75', label: '0.75x' },
                          { value: '1', label: '1.0x' },
                          { value: '1.25', label: '1.25x' },
                          { value: 'native', label: 'Native' },
                        ]}
                        onChange={(value) => setGraphic({ renderScale: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Sun shadows" hint="Low uses 1024² maps; High uses 3 cascades at 2048². Changes rebuild the paused scene.">
                      <Segmented
                        value={settings.shadows}
                        options={[
                          { value: 'off', label: 'Off' },
                          { value: 'low', label: 'Low' },
                          { value: 'high', label: 'High' },
                        ]}
                        onChange={(value) => setGraphic({ shadows: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Framerate target" hint="Caps rendering, not flight physics.">
                      <Segmented
                        value={settings.fpsTarget}
                        options={[
                          { value: 30, label: '30 FPS' },
                          { value: 60, label: '60 FPS' },
                          { value: 0, label: 'Uncapped' },
                        ]}
                        onChange={(value) => setGraphic({ fpsTarget: value })}
                      />
                    </SettingRow>
                  </SettingsSection>

                  <SettingsSection title="Post Processing" subtitle="Lens & camera effects">
                    <SettingRow label="Bloom"                         hint="Thresholded emitter glow, merged into the main effect pass.">
                      <Toggle value={settings.bloom} onChange={(value) => setGraphic({ bloom: value })} />
                    </SettingRow>
                    <SettingRow label="Camera motion smear" hint="Reprojected peripheral blur during turns and boost.">
                      <Toggle value={settings.motionBlur} onChange={(value) => setGraphic({ motionBlur: value })} />
                    </SettingRow>
                    <SettingRow label="Film grain">
                      <Toggle value={settings.filmGrain} onChange={(value) => setGraphic({ filmGrain: value })} />
                    </SettingRow>
                    <SettingRow label="Lens fringing">
                      <Toggle value={settings.lensFringing} onChange={(value) => setGraphic({ lensFringing: value })} />
                    </SettingRow>
                    <SettingRow label="Speed lines" hint="Radial streaks and smear while boosting.">
                      <Toggle value={settings.speedLines} onChange={(value) => setGraphic({ speedLines: value })} />
                    </SettingRow>
                    <SettingRow label="Vignette">
                      <Toggle value={settings.vignette} onChange={(value) => setGraphic({ vignette: value })} />
                    </SettingRow>
                  </SettingsSection>

                  <SettingsSection title="Environment Detail">
                    <SettingRow label="Ground clutter" hint="Decorative tufts, pebbles and drifts. No gameplay colliders.">
                      <Segmented
                        value={settings.clutter}
                        options={[
                          { value: 'off', label: 'Off' },
                          { value: 'medium', label: '1,200' },
                          { value: 'dense', label: '2,400' },
                        ]}
                        onChange={(value) => setGraphic({ clutter: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Weather particles" hint="Global rain, dust and embers. Map-owned weather keeps its own budget.">
                      <Segmented
                        value={settings.weather}
                        options={[
                          { value: 0.25, label: '25%' },
                          { value: 1, label: '100%' },
                        ]}
                        onChange={(value) => setGraphic({ weather: value })}
                      />
                    </SettingRow>
                  </SettingsSection>
                </>
              )}

              {settingsSection === 'CAMERA' && (
                <>
                  <SettingsSection title="Field of View" subtitle="Comfort & speed sense">
                    <RangeSetting
                      label="Base FOV"
                      hint="Lower is calmer; higher shows more of the arena."
                      value={settings.fov}
                      min={60}
                      max={100}
                      step={1}
                      onChange={(value) => onUpdateSettings({ fov: value })}
                      format={(value) => `${value}°`}
                    />
                    <SettingRow label="Dynamic speed FOV" hint="Expands FOV with airspeed. Disable for motion-sensitive pilots.">
                      <Toggle value={settings.speedFov} onChange={(value) => onUpdateSettings({ speedFov: value })} />
                    </SettingRow>
                  </SettingsSection>

                  <SettingsSection title="Comfort">
                    <RangeSetting
                      label="Camera bank"
                      hint="Cosmetic roll on the chase camera. 0° locks the horizon flat."
                      value={settings.cameraBank}
                      min={0}
                      max={10}
                      step={1}
                      onChange={(value) => onUpdateSettings({ cameraBank: value })}
                      format={(value) => `${value}°`}
                    />
                    <RangeSetting
                      label="Camera shake"
                      hint="Firing, impacts and terrain hits."
                      value={Math.round((settings.cameraShake ?? 1) * 100)}
                      min={0}
                      max={100}
                      step={5}
                      onChange={(value) => onUpdateSettings({ cameraShake: value / 100 })}
                      format={(value) => `${value}%`}
                    />
                  </SettingsSection>

                  <SettingsSection title="Chase Camera" subtitle="Applies live">
                    <SettingRow label="Distance">
                      <Segmented
                        value={settings.chaseDistance}
                        options={[
                          { value: 6, label: 'Close 6m' },
                          { value: 9, label: 'Medium 9m' },
                          { value: 13, label: 'Far 13m' },
                        ]}
                        onChange={(value) => onUpdateSettings({ chaseDistance: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Height">
                      <Segmented
                        value={settings.chaseHeight}
                        options={[
                          { value: 3, label: 'Low 3m' },
                          { value: 4.5, label: 'Std 4.5m' },
                          { value: 6, label: 'High 6m' },
                        ]}
                        onChange={(value) => onUpdateSettings({ chaseHeight: value })}
                      />
                    </SettingRow>
                  </SettingsSection>
                </>
              )}

              {settingsSection === 'AUDIO' && (
                <SettingsSection title="Audio Mixer" subtitle="Synthesized in-browser">
                  <div className="rounded border border-cyan-500/20 bg-cyan-500/[0.06] px-2.5 py-2 text-[9px] leading-relaxed text-slate-400">
                    Every voice is generated with Web Audio — no samples or audio files. The rotor,
                    weapons, arena ambience and proximity warning each have their own bus under
                    Master. Changes apply live during a mission.
                  </div>
                  {[
                    ['Master volume', 'audioMaster'],
                    ['Hangar music', 'audioMusic'],
                    ['Engine & rotor', 'audioEngine'],
                    ['Weapons & combat', 'audioWeapons'],
                    ['Atmosphere & weather', 'audioAtmosphere'],
                    ['Avionics & warnings', 'audioAvionics'],
                  ].map(([label, key]) => (
                    <RangeSetting
                      key={key}
                      label={label}
                      value={Math.round((settings[key] ?? 0.8) * 100)}
                      min={0}
                      max={100}
                      step={5}
                      onChange={(value) => onUpdateSettings({ [key]: value / 100 })}
                      format={(value) => `${value}%`}
                    />
                  ))}
                  <SettingRow label="Mute on focus loss">
                    <Toggle value={settings.muteOnBlur} onChange={(value) => onUpdateSettings({ muteOnBlur: value })} />
                  </SettingRow>
                </SettingsSection>
              )}

              {settingsSection === 'HUD' && (
                <>
                  <SettingsSection title="HUD Layout" subtitle="Scale & visibility">
                    <RangeSetting
                      label="HUD scale"
                      value={Math.round((settings.hudScale ?? 1) * 100)}
                      min={80}
                      max={120}
                      step={5}
                      onChange={(value) => onUpdateSettings({ hudScale: value / 100 })}
                      format={(value) => `${value}%`}
                    />
                    <RangeSetting
                      label="HUD opacity"
                      value={Math.round((settings.hudOpacity ?? 1) * 100)}
                      min={45}
                      max={100}
                      step={5}
                      onChange={(value) => onUpdateSettings({ hudOpacity: value / 100 })}
                      format={(value) => `${value}%`}
                    />
                  </SettingsSection>

                  <SettingsSection title="Combat Readouts">
                    <SettingRow label="Aim assist" hint="Micro-gimbal cone. The current baseline is 6°.">
                      <Segmented
                        value={settings.aimAssist}
                        options={[
                          { value: 0, label: 'Off' },
                          { value: 6, label: '6°' },
                          { value: 12, label: '12°' },
                          { value: 24, label: '24°' },
                        ]}
                        onChange={(value) => onUpdateSettings({ aimAssist: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Radar orientation">
                      <Segmented
                        value={settings.radarMode}
                        options={[
                          { value: 'heading', label: 'Heading-up' },
                          { value: 'north', label: 'North-up' },
                        ]}
                        onChange={(value) => onUpdateSettings({ radarMode: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Lead pipper">
                      <Segmented
                        value={settings.leadPipper}
                        options={[
                          { value: 'full', label: 'Diamond' },
                          { value: 'dot', label: 'Dot' },
                          { value: 'off', label: 'Off' },
                        ]}
                        onChange={(value) => onUpdateSettings({ leadPipper: value })}
                      />
                    </SettingRow>
                  </SettingsSection>

                  <SettingsSection title="Damage Effects" subtitle="Photosensitivity">
                    <SettingRow label="Low-hull warning">
                      <Segmented
                        value={settings.hullWarning}
                        options={[
                          { value: 'vignette', label: 'Vignette' },
                          { value: 'tint', label: 'Red tint' },
                          { value: 'off', label: 'Off' },
                        ]}
                        onChange={(value) => onUpdateSettings({ hullWarning: value })}
                      />
                    </SettingRow>
                    <SettingRow label="Screen glitch on hit" hint="Remove the scanline/channel split for photosensitive players.">
                      <Toggle value={settings.hitGlitch} onChange={(value) => onUpdateSettings({ hitGlitch: value })} />
                    </SettingRow>
                  </SettingsSection>

                  <SettingsSection title="Diagnostics">
                    <SettingRow label="In-flight telemetry overlay" hint="FPS, frame time, draw calls, triangles and active colliders.">
                      <Toggle value={settings.diagnostics} onChange={(value) => onUpdateSettings({ diagnostics: value })} />
                    </SettingRow>
                    <p className="pt-2 text-[9px] leading-relaxed text-slate-600">
                      HUD color themes are not exposed yet; the cyan tactical palette remains the
                      single palette until the HUD colors are tokenized.
                    </p>
                  </SettingsSection>
                </>
              )}

              {settingsSection === 'DATA' && (
                <>
                  <SettingsSection title="Profile Backup" subtitle="Move progress between browsers">
                    <p className="text-[10px] leading-relaxed text-slate-400">
                      Export copies the same JSON profile the game saves (Scrap, airframes, campaign,
                      records, stats, upgrades, paint). Import replaces the current local profile;
                      signed-in pilots will sync the imported save.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={onExportProfile}
                        className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 font-mono text-[9px] font-black uppercase tracking-wider text-gray-950 hover:bg-cyan-400"
                      >
                        <Download className="h-3.5 w-3.5" /> Export profile
                      </button>
                      <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 font-mono text-[9px] font-black uppercase tracking-wider text-cyan-200 hover:bg-cyan-500/20">
                        <Upload className="h-3.5 w-3.5" /> Import profile
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="hidden"
                          onChange={async (event) => {
                            const file = event.target.files?.[0];
                            if (!file) return;
                            onImportProfile(await file.text());
                            event.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  </SettingsSection>

                  <SettingsSection title="Reset Career" subtitle="Danger zone">
                    <p className="text-[10px] leading-relaxed text-slate-400">
                      Clears Scrap, purchases, upgrades, paint, campaign progress, records and stats.
                      Guest progress is local; signed-in pilots overwrite the cloud copy on the next
                      sync. Settings are kept. This cannot be undone.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <input
                        value={resetText}
                        onChange={(event) => setResetText(event.target.value)}
                        placeholder="Type RESET"
                        spellCheck={false}
                        className="w-36 rounded-lg border border-red-500/30 bg-slate-950 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider text-red-200 outline-none placeholder:text-red-900 focus:border-red-400/60"
                      />
                      <button
                        type="button"
                        disabled={resetText.trim().toUpperCase() !== 'RESET'}
                        onClick={() => {
                          onReset();
                          setResetText('');
                        }}
                        className="rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1.5 font-mono text-[9px] font-black uppercase tracking-wider text-red-300 transition-colors hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        Wipe career
                      </button>
                    </div>
                  </SettingsSection>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {briefingLevel !== null && (
        <MissionBriefing
          map={selectedMap}
          level={briefingLevel}
          perks={briefingPerks}
          perk={perkChoice}
          onSelectPerk={setPerkChoice}
          onDeploy={() => {
            const level = briefingLevel;
            const perk = perkChoice || briefingPerks[0]?.id || '';
            setBriefingLevel(null);
            onDeploy('campaign', level, null, { perk });
          }}
          onAbort={() => setBriefingLevel(null)}
        />
      )}
    </div>
  );
}
