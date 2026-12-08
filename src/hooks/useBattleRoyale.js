import { useCallback, useEffect, useRef, useState } from 'react';
import { BattleRoyaleClient } from '../network/BattleRoyaleClient';
import { cacheLabel, cacheTier } from '../game/LootManager';
import { weaponFor, moduleFor, modulesLabel } from '../config/rigConfig';

/** What a crate actually paid, appended to the pickup banner. */
function pickupModuleDetail(message) {
  const granted = String(message.module ?? '');
  if (!granted) return '';
  // A patch means the crate's module was a duplicate or both slots were taken.
  if (granted.startsWith('patch:')) return ' · +150 hull patch';
  const module = moduleFor(granted);
  return module ? ` · ${module.label} (${module.detail})` : '';
}

const LIVE_INTERVAL_MS = 250;
const FEED_LIMIT = 5;

const EMPTY_LIVE = {
  alive: 0,
  total: 0,
  kills: 0,
  health: 0,
  maxHealth: 0,
  phase: 'STABLE',
  radius: 0,
  cx: 0,
  cz: 0,
  damagePerSecond: 4,
  nextChangeIn: 0,
  elapsed: 0,
  localAlive: true,
  respawnIn: 0,
  lives: 0,
  ceiling: 250,
  ceilingActive: false,
  pings: [],
  bots: 0,
  rigTier: 0,
  rigLabel: 'Stock',
  rigColor: '#e2e8f0',
  modules: [],
  moduleLabel: 'No modules',
};

/**
 * Lobby + relay state for Sky Collapse. The WebSocket survives the switch from
 * the home screen into GameSession, so the match clock and remote pilots keep
 * running while React re-renders the shell.
 */
export function useBattleRoyale() {
  const clientRef = useRef(null);
  if (!clientRef.current) clientRef.current = new BattleRoyaleClient();

  const [status, setStatus] = useState('idle');
  const [room, setRoom] = useState(null);
  const [selfId, setSelfId] = useState(null);
  const [match, setMatch] = useState(null);
  const [live, setLive] = useState(EMPTY_LIVE);
  const [feed, setFeed] = useState([]);
  const [error, setError] = useState(null);
  const [localEliminated, setLocalEliminated] = useState(false);
  const [matchEnd, setMatchEnd] = useState(null);
  const [notice, setNotice] = useState(null);
  const [supplyDrop, setSupplyDrop] = useState(null);
  const lastLiveAt = useRef(0);
  const noticeSeq = useRef(0);

  const pushFeed = useCallback((entry) => {
    setFeed((previous) => [entry, ...previous].slice(0, FEED_LIMIT));
  }, []);

  useEffect(() => {
    const client = clientRef.current;
    const unsubscribe = client.subscribe((message) => {
      if (message.type === 'roomJoined' || message.type === 'lobby') {
        setRoom(message.room);
        setError(null);
        if (message.type === 'roomJoined') {
          setSelfId(message.selfId);
          setStatus('lobby');
        }
      } else if (message.type === 'matchStart') {
        setSelfId(message.selfId);
        setRoom(message.room);
        setMatch(message);
        setStatus('playing');
        setLocalEliminated(false);
        setMatchEnd(null);
        setFeed([]);
        setNotice(null);
        setSupplyDrop(null);
        setError(null);
      } else if (message.type === 'snapshot') {
        const now = performance.now();
        if (now - lastLiveAt.current < LIVE_INTERVAL_MS) return;
        lastLiveAt.current = now;
        const self = message.players.find((player) => player.id === client.selfId);
        setLive({
          alive: message.players.filter((player) => player.alive).length,
          total: message.players.length,
          kills: self?.kills ?? 0,
          health: self?.health ?? 0,
          maxHealth: self?.maxHealth ?? 0,
          phase: message.zone.phase,
          radius: message.zone.radius,
          cx: message.zone.cx,
          cz: message.zone.cz,
          damagePerSecond: message.zone.damagePerSecond,
          nextChangeIn: message.zone.nextChangeIn,
          elapsed: message.elapsed,
          localAlive: Boolean(self?.alive),
          respawnIn: self?.respawnIn ?? 0,
          lives: self?.lives ?? 0,
          ceiling: message.zone.ceiling ?? 0,
          ceilingActive: Boolean(message.zone.ceilingActive),
          pings: message.players
            .filter((player) => player.pinging && player.id !== client.selfId)
            .map((player) => player.callsign),
          bots: message.players.filter((player) => player.isBot).length,
          rigTier: self?.rigTier ?? 0,
          rigLabel: cacheTier(self?.rigTier ?? 0).label,
          rigColor: cacheTier(self?.rigTier ?? 0).color,
          weaponLabel: weaponFor(self?.rigTier ?? 0).label,
          modules: self?.modules ?? [],
          moduleLabel: modulesLabel(self?.modules),
        });
      } else if (message.type === 'pickup') {
        const id = ++noticeSeq.current;
        setNotice({
          id,
          label: cacheLabel(message.cacheType),
          detail: `${
            message.cacheType === 'shield'
              ? `Hull ${Math.round(message.health)}/${Math.round(message.maxHealth)}`
              : message.cacheType === 'overclock'
                ? 'Boost fully recharged'
                : 'Magazine and secondary topped up'
          } · ${cacheTier(message.rigTier ?? message.tier ?? 0).label} · ${
            weaponFor(message.rigTier ?? message.tier ?? 0).label
          }${pickupModuleDetail(message)}`,
          tier: message.rigTier ?? message.tier ?? 0,
          callsign: message.callsign,
          self: message.playerId === client.selfId,
          cacheType: message.cacheType,
        });
        setTimeout(() => {
          setNotice((previous) => (previous?.id === id ? null : previous));
        }, 3500);
        // Claiming the crate is what the banner was pointing at; drop it now.
        setSupplyDrop((previous) => (previous?.id === message.cacheId ? null : previous));
      } else if (message.type === 'eliminated') {
        if (message.victimId === client.selfId) setLocalEliminated(true);
        pushFeed({
          id: `${message.victimId}-${Date.now()}`,
          killer: message.killerCallsign || 'ION RING',
          victim: message.victimCallsign,
          weapon: message.weapon,
          selfKill: message.killerId === client.selfId,
          selfDeath: message.victimId === client.selfId,
        });
        setLive((previous) => ({ ...previous, alive: message.remaining }));
      } else if (message.type === 'supplyDrop') {
        // Wreckage is announced by the same packet but is not a staged drop: no
        // banner, just a line in the feed so the plume is worth flying through.
        if (message.wreck) {
          pushFeed({
            id: `wreck-${message.id}`,
            killer: 'WRECK',
            victim: `${cacheLabel(message.kind).toUpperCase()} SCRAP`,
            weapon: 'SIPHON',
            selfKill: false,
            selfDeath: false,
          });
        } else {
          const entry = {
            id: message.id,
            kind: message.kind,
            label: cacheLabel(message.kind),
            x: message.x,
            z: message.z,
          };
          setSupplyDrop(entry);
          pushFeed({
            id: `drop-${message.id}`,
            killer: 'CARRIER',
            victim: `${cacheLabel(message.kind).toUpperCase()} DROP`,
            weapon: 'SUPPLY',
            selfKill: false,
            selfDeath: false,
          });
          setTimeout(() => {
            setSupplyDrop((previous) => (previous?.id === entry.id ? null : previous));
          }, 8000);
        }
      } else if (message.type === 'respawn') {
        if (message.playerId === client.selfId) {
          setLocalEliminated(false);
          const id = ++noticeSeq.current;
          setNotice({
            id,
            label: 'SECOND DROP',
            detail: `Re-entering the ring · ${Math.round(message.health)}/${message.maxHealth} hull`,
            callsign: message.callsign,
            self: true,
            cacheType: 'respawn',
          });
          setTimeout(() => {
            setNotice((previous) => (previous?.id === id ? null : previous));
          }, 3500);
        } else {
          pushFeed({
            id: `respawn-${message.playerId}-${Date.now()}`,
            killer: 'DROPSHIP',
            victim: message.callsign,
            weapon: 'RE-ENTRY',
            selfKill: false,
            selfDeath: false,
          });
        }
      } else if (message.type === 'hack') {
        const id = ++noticeSeq.current;
        setNotice({
          id,
          label: 'RELAY SLICED',
          detail: `${message.callsign} downloaded an Apex rig from the mast${
            message.module ? ` · ${moduleFor(message.module)?.label ?? ''}` : ''
          }`,
          modules: message.modules,
          callsign: message.callsign,
          self: message.playerId === client.selfId,
          cacheType: 'hack',
        });
        pushFeed({
          id: `hack-${message.towerId}-${Date.now()}`,
          killer: message.callsign,
          victim: 'RELAY MAST',
          weapon: 'HACKED',
          selfKill: message.playerId === client.selfId,
          selfDeath: false,
        });
        setTimeout(() => {
          setNotice((previous) => (previous?.id === id ? null : previous));
        }, 3500);
      } else if (message.type === 'aegis') {
        const id = ++noticeSeq.current;
        setNotice({
          id,
          label: 'AEGIS OVERRIDE',
          detail: `${message.message ?? 'Stagnation detected'} · two hunter-killers on the storm fringe`,
          callsign: 'AEGIS',
          self: false,
          cacheType: 'aegis',
        });
        pushFeed({
          id: `aegis-${id}`,
          killer: 'AEGIS',
          victim: 'HUNTER-KILLERS',
          weapon: 'DEPLOYED',
          selfKill: false,
          selfDeath: false,
        });
        setTimeout(() => {
          setNotice((previous) => (previous?.id === id ? null : previous));
        }, 4500);
      } else if (message.type === 'matchEnd') {
        setMatchEnd(message);
        setRoom(message.room);
        setStatus('ended');
        setLive((previous) => ({
          ...previous,
          alive: message.winner ? 1 : 0,
          elapsed: message.elapsed,
        }));
      } else if (message.type === 'error') {
        setError(message.error);
        if (!client.room) setStatus('idle');
      } else if (message.type === 'disconnected') {
        setStatus('disconnected');
        setError('CONNECTION_LOST');
      }
    });
    return unsubscribe;
  }, [pushFeed]);

  useEffect(() => () => clientRef.current?.disconnect(), []);

  const createRoom = useCallback(async (options) => {
    setStatus('connecting');
    setError(null);
    try {
      await clientRef.current.createRoom(options);
    } catch (connectError) {
      setStatus('error');
      setError(connectError?.message || 'CONNECT_FAILED');
    }
  }, []);

  const joinRoom = useCallback(async (options) => {
    setStatus('connecting');
    setError(null);
    try {
      await clientRef.current.joinRoom(options);
    } catch (connectError) {
      setStatus('error');
      setError(connectError?.message || 'CONNECT_FAILED');
    }
  }, []);

  const startMatch = useCallback(() => {
    clientRef.current.startMatch();
  }, []);

  // Host-only lobby setting: fill the room with AI pilots so a solo or
  // two-pilot lobby still launches as a full match.
  const setAiFill = useCallback((aiFill) => {
    clientRef.current.send({ type: 'settings', aiFill: Boolean(aiFill) });
  }, []);

  // Host-only lobby setting: how hard the AI fill shoots. The room simulates
  // their fire, so the preset is a room option, not a client-side handicap.
  const setAiDifficulty = useCallback((aiDifficulty) => {
    clientRef.current.send({ type: 'settings', aiDifficulty });
  }, []);

  // The room survives a match, so the result screen can hand the pilot back to
  // the lobby still linked: the host launches and everyone drops again.
  const backToRoom = useCallback(() => {
    setMatchEnd(null);
    setFeed([]);
    setNotice(null);
    setSupplyDrop(null);
    setLocalEliminated(false);
    setStatus((previous) => (previous === 'ended' ? 'lobby' : previous));
  }, []);

  const leaveRoom = useCallback(() => {
    // Announce the exit before closing so the host drops the seat immediately;
    // the relay's silence timeout is only the fallback for a closed tab.
    clientRef.current.leave();
    setStatus('idle');
    setRoom(null);
    setSelfId(null);
    setMatch(null);
    setLive(EMPTY_LIVE);
    setFeed([]);
    setLocalEliminated(false);
    setMatchEnd(null);
    setNotice(null);
    setSupplyDrop(null);
    setError(null);
  }, []);

  return {
    clientRef,
    status,
    room,
    selfId,
    match,
    live,
    feed,
    error,
    localEliminated,
    matchEnd,
    notice,
    supplyDrop,
    isHost: Boolean(room && selfId === room.hostId),
    createRoom,
    joinRoom,
    startMatch,
    setAiFill,
    setAiDifficulty,
    backToRoom,
    leaveRoom,
  };
}
