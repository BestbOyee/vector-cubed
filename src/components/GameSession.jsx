import React, { Suspense, lazy, useEffect, useMemo } from 'react';
// The HUD is a separate request: it is icon-heavy and only needed once a
// session exists, so it must not weigh down the world chunk.
const HUD = lazy(() => import('./HUD'));
import PauseMenu from './PauseMenu';
import { useWorld } from '../hooks/useWorld';
import { useFlightLoop } from '../hooks/useFlightLoop';
import { TransmissionQueue } from '../game/narrative/TransmissionQueue';
import { createDevPerf, disposeDevPerf } from '../dev/devPerf';
import { createFlightTuner } from '../dev/FlightTuner';

/**
 * The entire live 3D session. It is mounted only for PLAYING/PAUSED and keyed by
 * run id, so mounting builds a fresh world and unmounting disposes every Three.js
 * resource, listener and render loop. Home and debrief never see a live canvas.
 */
export default function GameSession({ shell, run }) {
  // One radio log per live session: the queue is advanced by the flight loop
  // and read by the HUD strip. Remounting (new run id) starts a fresh log.
  const radio = useMemo(() => new TransmissionQueue(), []);

  const { world, worldRef } = useWorld({
    containerRef: shell.containerRef,
    selectedDrone: shell.selectedDrone,
    airframe: shell.airframe,
    skin: shell.skin,
    selectedMap: shell.selectedMap,
    settings: shell.settings,
    settingsRef: shell.settingsRef,
    appStateRef: shell.appStateRef,
    devRef: shell.devRef,
    setVisionMode: shell.setVisionMode,
    onToggleCamera: shell.toggleCamera,
    run,
    battleRoyale: shell.battleRoyale,
    brClient: shell.battleRoyale.clientRef.current,
  });

  useFlightLoop({
    world,
    worldRef,
    appStateRef: shell.appStateRef,
    run,
    modeRef: shell.modeRef,
    profileRef: shell.profileRef,
    campaignLevelRef: shell.campaignLevelRef,
    cameraModeRef: shell.cameraModeRef,
    gameRef: shell.gameRef,
    selectedMap: shell.selectedMap,
    grant: shell.grant,
    setCampaignState: shell.setCampaignState,
    setRunResult: shell.setRunResult,
    setAppState: shell.setAppState,
    setTelemetry: shell.setTelemetry,
    setCombatState: shell.setCombatState,
    settingsRef: shell.settingsRef,
    devRef: shell.devRef,
    radio,
    battleRoyale: shell.battleRoyale,
    brClient: shell.battleRoyale.clientRef.current,
  });

  // Pause is immediate: the moment the menu opens, the mission graph is
  // suspended (rotor, ambience, recorded layers, positional panners). Resume
  // only happens on the PLAYING transition, so the pause menu's own key and
  // pointer events cannot restart the audio.
  useEffect(() => {
    const audio = world?.audio;
    if (!audio) return;
    if (shell.appState === 'PAUSED') audio.pause();
    else if (shell.appState === 'PLAYING') audio.unpause();
  }, [shell.appState, world]);

  // DEV account only: live flight tuning and a GPU/CPU frame-time overlay.
  // Both are torn down with the session so a normal run never pays for them.
  useEffect(() => {
    if (!shell.devMode || !world) return undefined;
    createDevPerf(world.renderer);
    const tuner = createFlightTuner({ physics: world.physics, camera: world.camera });
    return () => {
      tuner?.dispose();
      disposeDevPerf();
    };
  }, [shell.devMode, world]);

  return (
    <>
      <div ref={shell.containerRef} className="absolute inset-0" />
      <Suspense fallback={null}>
        <HUD
          settings={shell.settings}
          telemetry={shell.telemetry}
          combatState={shell.combatState}
          selectedMap={shell.selectedMap}
          cameraMode={shell.cameraMode}
          visionMode={shell.visionMode}
          campaign={shell.campaignState}
          mode={shell.mode}
          scrap={shell.profile.scrap}
          radio={radio}
          battleRoyale={shell.battleRoyale}
          onPause={shell.handlePause}
        />
      </Suspense>
      {shell.appState === 'PAUSED' && (
        <PauseMenu
          mapName={shell.selectedMap.name}
          mode={shell.mode}
          level={run.level}
          devMode={shell.devMode}
          isBattleRoyale={run.mode === 'battleRoyale'}
          onOpenDevTools={shell.handleDevOpen}
          onResume={shell.handleResume}
          onRestart={shell.handleRestartRun}
          onAbandon={shell.handleAbandon}
        />
      )}
    </>
  );
}
