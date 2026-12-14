import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  Globe2,
  Loader2,
  LogOut,
  Play,
  Radio,
  RefreshCw,
  Shield,
  Users,
  Wifi,
} from 'lucide-react';
import { checkRelays } from '../network/relayCheck';
import { AI_DIFFICULTIES, AI_FILL_TARGET, aiGunsPerPilot } from '../game/royaleRooms';

const AI_SKILL_ORDER = ['rookie', 'pilot', 'ace'];

const ERROR_COPY = {
  CONNECT_FAILED: 'Could not reach the room relay. Press Test connection to see what this network blocks.',
  CONNECT_TIMEOUT: 'The room relay did not answer. Check the network, then try Test connection.',
  CONNECTION_LOST: 'The link to the room dropped. Press Create room to host a fresh room, or join the code again.',
  ROOM_NOT_FOUND: 'No pilot is hosting that code. Check the five characters, and ask the host to keep the game open.',
  ROOM_FULL: 'That room is full. A duel holds 32 pilots, a survival room four.',
  MATCH_IN_PROGRESS: 'That match has already started.',
  HOST_ONLY: 'Only the room host can launch.',
  JOIN_FIRST: 'Join a room first.',
  INVALID_MESSAGE: 'The room rejected a malformed packet.',
  UNKNOWN_MESSAGE: 'The room did not recognise that request.',
  SERVER_ERROR: 'Room relay error. Try again.',
};

function errorCopy(code) {
  if (!code) return null;
  return ERROR_COPY[code] ?? String(code).replaceAll('_', ' ');
}

function PilotRow({ pilot, selfId, live = false }) {
  // In the lobby nobody has launched, so `alive` is false for every seat. Only
  // treat that as eliminated once a match is actually running.
  const ready = pilot.alive || !live;
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
        pilot.id === selfId
          ? 'border-cyan-500/40 bg-cyan-500/10'
          : 'border-slate-800 bg-slate-950/40'
      }`}
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border font-mono text-[10px] font-black ${
          ready ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300' : 'border-slate-800 text-slate-600'
        }`}
      >
        {String(pilot.id).padStart(2, '0')}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-mono text-[11px] font-bold uppercase tracking-wider text-slate-200">
            {pilot.callsign}
          </span>
          {pilot.id === selfId && (
            <span className="rounded bg-cyan-500 px-1 py-px font-mono text-[7px] font-black uppercase tracking-wider text-gray-950">
              You
            </span>
          )}
          {pilot.isHost && <Crown className="h-3 w-3 shrink-0 text-amber-300" />}
          {pilot.isBot && (
            <span className="rounded bg-slate-700/70 px-1 py-px font-mono text-[7px] font-black uppercase tracking-wider text-slate-300">
              AI
            </span>
          )}
        </div>
        <div className="font-mono text-[8px] uppercase tracking-wider text-slate-500">
          {live && !pilot.alive ? 'Eliminated' : `${Math.round(pilot.health)} hull`}
          {pilot.kills > 0 ? ` · ${pilot.kills} kills` : ''}
          {pilot.wins > 0 ? ` · ${pilot.wins}W` : ''}
        </div>
      </div>
      {ready ? (
        <Radio className="h-3.5 w-3.5 text-emerald-400" />
      ) : (
        <span className="h-1.5 w-1.5 rounded-full bg-slate-700" />
      )}
    </div>
  );
}

/**
 * Room-code lobby for Sky Collapse. No matchmaking service and no accounts:
 * one pilot creates a room, the relay prints a five-character code, and every
 * other device joins with it.
 */
export default function BattleRoyaleLobby({
  profile,
  selectedMap,
  airframe,
  authUser,
  battleRoyale,
  settings,
  onUpdateSettings,
  onCreate,
  onJoin,
  onLeave,
  onStart,
}) {
  const defaultCallsign = useMemo(
    () => (authUser?.username || 'PILOT').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16),
    [authUser?.username]
  );
  const [callsign, setCallsign] = useState(defaultCallsign);
  const [code, setCode] = useState('');
  // The host chooses what the room is for: Sky Collapse, or Duo Survival.
  const [roomMode, setRoomMode] = useState('duel');
  const [copied, setCopied] = useState(false);
  const [probing, setProbing] = useState(false);
  const [relayProbe, setRelayProbe] = useState(null);

  useEffect(() => {
    setCallsign(defaultCallsign);
  }, [defaultCallsign]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const room = battleRoyale.room;
  const inRoom = Boolean(room && battleRoyale.status !== 'idle' && battleRoyale.status !== 'disconnected');
  const connected = battleRoyale.status === 'connecting';
  const error = errorCopy(battleRoyale.error);
  const pilots = room?.players ?? [];
  const aiFill = room?.aiFill !== false;
  // The room is authoritative while linked; outside a room the chips show the
  // skill this host used last, which is what Create room will ask for.
  const savedAiDifficulty = settings?.aiDifficulty ?? 'pilot';
  const aiDifficulty = room?.aiDifficulty ?? savedAiDifficulty;
  const humanCount = pilots.filter((pilot) => !pilot.isBot).length;
  const botCount = pilots.filter((pilot) => pilot.isBot).length;
  // The fill is added at launch, so the roster is still human-only here: count
  // the bots the room *will* create, or the caption promises two guns and the
  // match hands one.
  const fillBots = aiFill ? Math.max(botCount, AI_FILL_TARGET - humanCount) : botCount;
  const aiGuns = aiGunsPerPilot(aiDifficulty, humanCount, fillBots);
  // With AI fill on, one pilot is a valid lobby: the room fills itself to eight.
  const coop = inRoom ? room?.mode === 'coop' : roomMode === 'coop';
  // A survival run needs one pilot; a duel lobby still needs a partner or fill.
  const canStart = battleRoyale.isHost && (coop ? pilots.length >= 1 : pilots.length >= 2 || aiFill);
  const mapName = useMemo(() => {
    const map = selectedMap;
    return map?.name ?? 'Verdant Park';
  }, [selectedMap]);

  const create = () => {
    const safe = callsign.trim().slice(0, 16) || defaultCallsign;
    setCallsign(safe);
    onCreate({
      callsign: safe,
      droneId: profile.equipped,
      hull: airframe.hull,
      mapId: selectedMap.id,
      arenaRadius: selectedMap.arenaRadius ?? 390,
      aiDifficulty: savedAiDifficulty,
      mode: roomMode,
    });
  };

  const join = () => {
    if (code.length !== 5) return;
    const safe = callsign.trim().slice(0, 16) || defaultCallsign;
    setCallsign(safe);
    onJoin({
      callsign: safe,
      droneId: profile.equipped,
      hull: airframe.hull,
      code,
    });
  };

  // On a managed Chromebook there is no devtools, so the lobby has to be able
  // to answer "is this network blocking the relay?" itself.
  const testConnection = async () => {
    setProbing(true);
    try {
      setRelayProbe(await checkRelays());
    } catch {
      setRelayProbe([]);
    } finally {
      setProbing(false);
    }
  };
  const reachable = relayProbe?.filter((result) => result.ok).length ?? 0;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mt-5 grid flex-1 gap-5 lg:grid-cols-[1.1fr_1fr]">
      <section className="space-y-3">
        <div className="rounded-xl border border-cyan-500/30 bg-[radial-gradient(ellipse_at_top_left,_rgba(34,211,238,0.14),_rgba(2,6,23,0.2)_65%)] p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-mono text-[9px] font-black uppercase tracking-[0.3em] text-cyan-400">
                {coop ? 'Duo Survival' : 'Sky Collapse'}
              </div>
              <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-100">
                {coop ? 'Co-op survival' : 'Battle Royale'}
              </h2>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10">
              <Globe2 className="h-5 w-5 text-cyan-300" />
            </span>
          </div>
          <p className="mt-3 max-w-xl text-[12px] leading-relaxed text-slate-400">
            {coop
              ? 'Up to four pilots share one arena and one hostile wave clock. Five waves of drones arrive in growing numbers; the room owns every hull, so both guns hit the same machine. No storm, no bot pilots, no second drop — keep the wing flying and clear all five.'
              : 'Up to 32 pilots drop from 450 m into the ion ring. The wall collapses in three phases and its ceiling descends with it, so climbing above the fight is not a strategy. Rooms of two to four get a second drop — one extra life — and AI fill tops the lobby up to eight combatants.'}
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {(coop
              ? [
                  ['FORMAT', '4 pilots'],
                  ['WAVES', '5'],
                  ['LIVES', '1'],
                ]
              : [
                  ['FORMAT', '32 pilots'],
                  ['RING', '2:15–4:30'],
                  ['LIVES', '1–2'],
                ]
            ).map(([label, value]) => (
              <div key={label} className="rounded-lg border border-slate-800 bg-slate-950/50 px-2.5 py-2">
                <div className="font-mono text-[7px] font-bold uppercase tracking-wider text-slate-600">
                  {label}
                </div>
                <div className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                  {value}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">
              <span className="mr-1.5 text-cyan-500/50">//</span>Pilot Link
            </h3>
            <span className="flex items-center gap-1 font-mono text-[8px] uppercase tracking-wider text-slate-500">
              <Shield className="h-3 w-3 text-emerald-400" /> {airframe.name}
            </span>
          </div>
          <label className="mt-3 block font-mono text-[8px] uppercase tracking-wider text-slate-500">
            Callsign
            <input
              value={callsign}
              maxLength={16}
              onChange={(event) => setCallsign(event.target.value)}
              disabled={inRoom || connected}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs font-bold uppercase tracking-wider text-slate-200 outline-none transition-colors focus:border-cyan-500/60 disabled:opacity-60"
            />
          </label>
          <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[8px] uppercase tracking-wider text-slate-500">
            <span>Arena · <span className="text-slate-300">{mapName}</span></span>
            <span>{selectedMap.arenaRadius ?? 390} m radius</span>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 font-mono text-[9px] uppercase tracking-wider text-red-300">
            {error}
          </div>
        )}

        {!inRoom && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-mono text-[8px] font-bold uppercase tracking-[0.18em] text-slate-500">
                <Wifi className="h-3 w-3 text-cyan-400" /> Relay check
              </span>
              <button
                type="button"
                onClick={testConnection}
                disabled={probing || connected}
                className="flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 font-mono text-[8px] font-bold uppercase tracking-wider text-slate-300 transition-colors hover:border-cyan-500/40 hover:text-cyan-200 disabled:cursor-not-allowed disabled:text-slate-600"
              >
                {probing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                {probing ? 'Testing' : 'Test connection'}
              </button>
            </div>
            {relayProbe ? (
              <div className="mt-1.5 space-y-1">
                {relayProbe.map((result) => (
                  <div
                    key={result.id}
                    className="flex items-center justify-between gap-2 font-mono text-[8px] uppercase tracking-wider"
                  >
                    <span className="text-slate-500">{result.label}</span>
                    <span
                      className={
                        result.ok
                          ? result.rtt != null
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                          : 'text-red-300'
                      }
                    >
                      {result.ok
                        ? result.rtt != null
                          ? `reachable · ${result.rtt} ms`
                          : 'connected, no echo'
                        : `failed · ${result.reason}${result.web ? ` · web ${result.web}` : ''}`}
                    </span>
                  </div>
                ))}
                <p className="pt-0.5 font-mono text-[8px] uppercase tracking-wider text-slate-600">
                  {reachable > 0
                    ? `${reachable}/${relayProbe.length} relays reachable — rooms work from this device`
                    : 'No relay answers. If another browser on this device passes, an extension, private relay or firewall is refusing cross-origin WebSockets; otherwise the network blocks the ports.'}
                </p>
              </div>
            ) : (
              <p className="mt-1 font-mono text-[8px] uppercase tracking-wider text-slate-600">
                Run this on the Chromebook before blaming the room code.
              </p>
            )}
          </div>
        )}

        {!inRoom && (
          <div className="mb-2 grid grid-cols-2 gap-2">
            {[
              { id: 'duel', label: 'Sky Collapse', note: 'Last pilot standing' },
              { id: 'coop', label: 'Duo Survival', note: 'Shared waves, no storm' },
            ].map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setRoomMode(option.id)}
                className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                  roomMode === option.id
                    ? 'border-cyan-500/40 bg-cyan-500/10'
                    : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                }`}
              >
                <span
                  className={`block font-mono text-[10px] font-black uppercase tracking-[0.16em] ${
                    roomMode === option.id ? 'text-cyan-200' : 'text-slate-400'
                  }`}
                >
                  {option.label}
                </span>
                <span className="mt-0.5 block font-mono text-[8px] uppercase tracking-wider text-slate-500">
                  {option.note}
                </span>
              </button>
            ))}
          </div>
        )}

        {!inRoom && (
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={create}
              disabled={connected || callsign.trim().length < 3}
              className="flex items-center justify-center gap-2 rounded-xl bg-cyan-500 py-3 font-mono text-[10px] font-black uppercase tracking-[0.18em] text-gray-950 transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-500"
            >
              {connected ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Create room
            </button>
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2">
              <div className="flex gap-1.5">
                <input
                  value={code}
                  maxLength={5}
                  placeholder="CODE"
                  onChange={(event) =>
                    setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                  }
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-center font-mono text-sm font-black tracking-[0.35em] text-cyan-200 outline-none transition-colors placeholder:text-slate-700 focus:border-cyan-500/60"
                />
                <button
                  type="button"
                  onClick={join}
                  disabled={connected || code.length !== 5 || callsign.trim().length < 3}
                  className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 font-mono text-[9px] font-black uppercase tracking-wider text-cyan-200 transition-colors hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600"
                >
                  Join
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-3">
        {!inRoom ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-5">
            <h3 className="font-mono text-[10px] font-black uppercase tracking-[0.18em] text-slate-300">
              <span className="mr-1.5 text-cyan-500/50">//</span>How to fly together
            </h3>
            <ol className="mt-3 space-y-3 text-[11px] leading-relaxed text-slate-400">
              <li className="flex gap-2">
                <span className="font-mono text-[9px] font-black text-cyan-400">01</span>
                <span>One pilot selects an arena and presses <strong className="text-slate-200">Create room</strong>. Their browser hosts the room, so that tab stays open.</span>
              </li>
              <li className="flex gap-2">
                <span className="font-mono text-[9px] font-black text-cyan-400">02</span>
                <span>Share the five-character code. Friends open this site on their own device and press <strong className="text-slate-200">Join</strong>.</span>
              </li>
              <li className="flex gap-2">
                <span className="font-mono text-[9px] font-black text-cyan-400">03</span>
                <span>The host launches when everyone is in. All pilots spawn at altitude and dive into the ring.</span>
              </li>
              <li className="flex gap-2">
                <span className="font-mono text-[9px] font-black text-cyan-400">04</span>
                <span>The room stays together after the match ends — the host can launch another drop for the same code straight away.</span>
              </li>
            </ol>
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-2 font-mono text-[8px] uppercase leading-relaxed tracking-wider text-amber-200/80">
              <Users className="mt-0.5 h-3 w-3 shrink-0" />
              No server to start: the host's browser runs the room and the code is the only invite. Traffic is relayed over HTTPS on port 443, so school Chromebooks and locked-down networks can join.
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/[0.06] p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-[8px] font-bold uppercase tracking-[0.2em] text-slate-500">
                    Room code
                  </div>
                  <div className="mt-1 font-mono text-3xl font-black tracking-[0.24em] text-cyan-200">
                    {room.code}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={copyCode}
                  className="flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-slate-950/50 px-2.5 py-2 font-mono text-[8px] font-bold uppercase tracking-wider text-cyan-200 transition-colors hover:bg-cyan-500/10"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-cyan-500/15 pt-2 font-mono text-[8px] uppercase tracking-wider text-slate-400">
                <span>{mapName} · {room.arenaRadius} m</span>
                <span className="flex items-center gap-1 text-cyan-300">
                  <Users className="h-3 w-3" /> {pilots.length}/{room.maxPilots} linked
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="font-mono text-[9px] font-black uppercase tracking-[0.18em] text-slate-300">
                  Roster
                </h3>
                <span className="font-mono text-[8px] uppercase tracking-wider text-slate-600">
                  {battleRoyale.isHost ? 'You are host' : 'Waiting for host'}
                </span>
              </div>
              <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                {pilots.map((pilot) => (
                  <PilotRow
                    key={pilot.id}
                    pilot={pilot}
                    selfId={battleRoyale.selfId}
                    live={room?.state === 'playing'}
                  />
                ))}
              </div>
            </div>

            {coop && (
              <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 font-mono text-[8px] uppercase tracking-wider text-cyan-200">
                Duo survival · five waves of drones, no storm, no AI pilots. Up to four pilots.
              </div>
            )}

            {!coop && (<button
              type="button"
              onClick={() => battleRoyale.setAiFill?.(!aiFill)}
              disabled={!battleRoyale.isHost}
              className={`flex items-center justify-between rounded-xl border px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-wider transition-colors ${
                aiFill
                  ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
                  : 'border-slate-800 bg-slate-950/40 text-slate-500'
              } ${battleRoyale.isHost ? 'hover:border-cyan-500/50' : 'cursor-not-allowed opacity-70'}`}
            >
              <span className="flex items-center gap-1.5">
                <Bot className="h-3.5 w-3.5" /> AI fill
              </span>
              <span>{aiFill ? 'On · fills to 8 bots and pilots' : 'Off · human pilots only'}</span>
            </button>)}

            {!coop && (<div className="flex items-center justify-between px-0.5 font-mono text-[8px] font-bold uppercase tracking-wider text-slate-600">
              <span>AI skill</span>
              <span className="text-slate-700">
                {aiFill
                  ? `${aiGuns} gun${aiGuns === 1 ? '' : 's'} per pilot`
                  : 'how hard the fill shoots'}
              </span>
            </div>)}

            {!coop && (<div
              className={`grid grid-cols-3 gap-1.5 transition-opacity ${
                aiFill ? 'opacity-100' : 'pointer-events-none opacity-40'
              }`}
            >
              {AI_SKILL_ORDER.map((id) => {
                const active = aiDifficulty === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      battleRoyale.setAiDifficulty?.(id);
                      // Remembered locally so the next Create room starts here.
                      onUpdateSettings?.({ aiDifficulty: id });
                    }}
                    disabled={!battleRoyale.isHost}
                    className={`rounded-lg border px-2 py-2 font-mono text-[8px] font-bold uppercase tracking-wider transition-colors ${
                      active
                        ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
                        : 'border-slate-800 bg-slate-950/40 text-slate-500'
                    } ${battleRoyale.isHost ? 'hover:border-cyan-500/50' : 'cursor-not-allowed opacity-70'}`}
                  >
                    {AI_DIFFICULTIES[id].label}
                  </button>
                );
              })}
            </div>)}

            <div className="grid grid-cols-[1fr_auto] gap-2">
              <button
                type="button"
                onClick={onStart}
                disabled={!canStart}
                className="flex items-center justify-center gap-2 rounded-xl bg-cyan-500 py-3 font-mono text-[10px] font-black uppercase tracking-[0.18em] text-gray-950 transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                <Play className="h-4 w-4" />
                {battleRoyale.isHost
                  ? coop
                    ? pilots.length === 0
                      ? 'Need one pilot'
                      : `Launch survival · ${pilots.length}`
                    : pilots.length < 2
                      ? aiFill
                        ? 'Launch solo vs AI'
                        : 'Need one more pilot'
                      : `Launch ${pilots.length} pilots`
                  : 'Host launches the match'}
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 px-3 font-mono text-[9px] font-bold uppercase tracking-wider text-slate-500 transition-colors hover:border-red-500/30 hover:text-red-300"
              >
                <LogOut className="h-3.5 w-3.5" /> Leave
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
