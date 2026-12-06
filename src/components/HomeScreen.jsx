import React, { useState } from 'react';
import {
  Check,
  Cloud,
  Coins,
  Crosshair,
  Gauge,
  Layers,
  Lock,
  LogOut,
  Paintbrush,
  Palette,
  Play,
  Rocket,
  Settings,
  Shield,
  ShoppingCart,
  Skull,
  Trophy,
  UserRound,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { ACHIEVEMENTS } from '../game/profile';
import { LEVELS_PER_MAP } from '../game/CampaignRun';
import { getAirframeBars } from '../config/dronesConfig';
import {
  applyUpgrades,
  MAX_UPGRADE_LEVEL,
  SKINS,
  UPGRADE_MODULES,
  upgradeCost,
} from '../game/upgrades';

const TABS = [
  { id: 'DEPLOY', label: 'Deploy', icon: Play },
  { id: 'SHOP', label: 'Shop', icon: ShoppingCart },
  { id: 'GARAGE', label: 'Garage', icon: Wrench },
  { id: 'ACHIEVEMENTS', label: 'Awards', icon: Trophy },
  { id: 'SETTINGS', label: 'Settings', icon: Settings },
];

const CONTROLS = [
  ['SPACE', 'Fire'],
  ['W / S', 'Throttle'],
  ['A / D', 'Yaw'],
  ['↑ / ↓', 'Pitch'],
  ['SHIFT', 'Boost'],
  ['X', 'Brake'],
  ['R', 'Reload / active'],
  ['Q / RMB', 'Secondary'],
  ['1 / 2 / 3', 'Secondary mode'],
  ['F', 'Ability'],
  ['C', 'Camera'],
  ['V', 'Visor mode'],
  ['G', 'Auto-level'],
];

const MODULE_ICONS = { plating: Shield, weapons: Crosshair, motors: Gauge };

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
  const affordable = profile.coins >= drone.price;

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
            <span className="rounded bg-slate-800/80 px-1 py-px font-mono text-[8px] uppercase tracking-wider text-cyan-300">
              {drone.role}
            </span>
          </div>
          <h3 className="truncate text-[13px] font-bold text-slate-100">{drone.name}</h3>
        </div>
        <span className="flex items-center gap-1 font-mono text-[11px] font-bold text-amber-300">
          <Coins className="h-3 w-3" />
          {drone.price === 0 ? 'FREE' : drone.price}
        </span>
      </div>

      <p className="text-[10px] leading-relaxed text-slate-400">{drone.description}</p>

      <div className="rounded-md border border-cyan-500/20 bg-cyan-500/5 px-2 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 font-mono text-[8px] font-bold uppercase tracking-wider text-cyan-300">
            <Zap className="h-2.5 w-2.5" /> {drone.ability.name}
          </span>
          <span className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
            {drone.ability.cooldown}s cd · F
          </span>
        </div>
        <div className="mt-0.5 text-[9px] leading-snug text-slate-400">
          {drone.ability.description}
        </div>
      </div>

      <AirframeStats drone={drone} />

      <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2">
        <span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
          {drone.weapon.name} · {drone.weapon.damage} dmg
        </span>
        {owned ? (
          <button
            type="button"
            onClick={() => onEquip(drone.id)}
            disabled={equipped}
            className={`rounded-md px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
              equipped
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            {equipped ? 'Equipped' : 'Equip'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onBuy(drone)}
            disabled={!affordable}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
              affordable
                ? 'bg-amber-400 text-gray-950 hover:bg-amber-300'
                : 'cursor-not-allowed bg-slate-800 text-slate-500'
            }`}
          >
            {affordable ? <ShoppingCart className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
            Buy
          </button>
        )}
      </div>
    </div>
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
  onClose,
  onReset,
  authUser = null,
  syncStatus = 'idle',
  onOpenAuth,
  onLogout,
  defaultMode = 'sandbox',
}) {
  const [tab, setTab] = useState('DEPLOY');
  const [mode, setMode] = useState(defaultMode);

  const unlockedLevel = Math.min(
    LEVELS_PER_MAP,
    (profile.campaign[selectedMap.id] ?? 0) + 1
  );
  const equipped = profile.owned.includes(profile.equipped) ? profile.equipped : profile.owned[0];
  const bestEndless = profile.records?.endless?.[selectedMap.id] ?? null;

  return (
    <div className="absolute inset-0 z-50 overflow-y-auto bg-slate-950/95 backdrop-blur-md">
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 py-6">
        <header className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-[0.32em] text-cyan-400">
              Drone Combat
            </div>
            <h1 className="mt-0.5 text-2xl font-black tracking-tight text-slate-100">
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
                <span
                  className={`flex items-center gap-1 font-mono text-[8px] font-bold uppercase tracking-wider ${syncTone(syncStatus)}`}
                  title="Cloud save status"
                >
                  <Cloud className="h-2.5 w-2.5" /> {SYNC_COPY[syncStatus] ?? 'LINKED'}
                </span>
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
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 transition-colors hover:border-cyan-500/50 hover:bg-slate-800"
              >
                <UserRound className="h-3.5 w-3.5 text-slate-400" />
                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  // Pilot: <span className="text-slate-200">Guest</span>
                </span>
                <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[8px] font-bold uppercase tracking-wider text-cyan-300">
                  Link
                </span>
              </button>
            )}
            <span className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 font-mono text-sm font-bold text-amber-300">
              <Coins className="h-4 w-4" />
              {profile.coins.toLocaleString()}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-300 transition-colors hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              Return
            </button>
          </div>
        </header>

        <nav className="mt-4 flex gap-1 rounded-lg border border-slate-800 bg-slate-950/60 p-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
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
                onClick={() => setMode('sandbox')}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  mode === 'sandbox'
                    ? 'border-cyan-500/60 bg-cyan-500/5'
                    : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-100">
                    <Rocket className="h-4 w-4 text-cyan-400" /> Sandbox
                  </span>
                  {mode === 'sandbox' && <Check className="h-4 w-4 text-cyan-400" />}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  Free flight on any arena with endless hostiles. No win condition, no coin loss —
                  the place to learn a new airframe.
                </p>
              </button>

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
                  Each level raises hostile hull, speed and fire rate.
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
                  hull; coins accrue per kill until your third airframe goes down.
                </p>
              </button>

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
                          onClick={() => onDeploy('campaign', level)}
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
                onClick={() => onDeploy(mode, unlockedLevel)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 py-3 font-mono text-xs font-black uppercase tracking-[0.2em] text-gray-950 transition-colors hover:bg-cyan-400"
              >
                <Play className="h-4 w-4" />
                {mode === 'campaign'
                  ? 'Start campaign'
                  : mode === 'endless'
                    ? 'Start survival'
                    : 'Launch sandbox'}
              </button>
            </section>

            <section className="space-y-3">
              <h2 className="hud-label">Arena</h2>
              <div className="hud-scroll grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                {maps.map((map) => {
                  const active = map.id === selectedMap.id;
                  return (
                    <button
                      key={map.id}
                      type="button"
                      onClick={() => onSelectMap(map)}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-cyan-500/60 bg-cyan-500/10'
                          : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                      }`}
                    >
                      <div className="truncate text-[11px] font-bold text-slate-100">{map.name}</div>
                      <div className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
                        Lv {profile.campaign[map.id] ?? 0}/{LEVELS_PER_MAP}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                <div className="flex items-center justify-between">
                  <span className="hud-label">Airframe</span>
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTab('GARAGE')}
                      className="font-mono text-[9px] uppercase tracking-wider text-cyan-400 hover:text-cyan-300"
                    >
                      Garage
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('SHOP')}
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
          const statValue = (frame, stat) =>
            stat === 'hull' ? frame.hull : stat === 'damage' ? frame.weapon.damage : frame.maxThrust;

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
                    const affordable = profile.coins >= cost;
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
                                <Coins className="h-3 w-3" /> {cost}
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
                    const affordable = profile.coins >= paint.price;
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
            </div>
          );
        })()}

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
                    <Coins className="h-3 w-3" />
                    {achievement.reward}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'SETTINGS' && (
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <h2 className="hud-label">Controls</h2>
              <div className="mt-2 space-y-1.5">
                {CONTROLS.map(([key, action]) => (
                  <div key={key} className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-slate-400">{action}</span>
                    <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-200">
                      {key}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-slate-500">
                Rebinding is not wired yet — this list is the current fixed layout.
              </p>
            </section>

            <section className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
              <h2 className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-red-300">
                Save data
              </h2>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
                Guest progress is stored in this browser. Signed-in pilots also sync to the
                commander's server, so a reset overwrites both copies on the next sync. Resetting
                cannot be undone.
              </p>
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      'Reset coins, purchases and campaign progress? Signed-in progress will also be overwritten on the server.'
                    )
                  ) {
                    onReset();
                  }
                }}
                className="mt-3 rounded-lg border border-red-500/40 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-red-300 transition-colors hover:bg-red-500/10"
              >
                Reset progress
              </button>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
