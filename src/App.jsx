import React from 'react';
import { DRONES } from './config/dronesConfig';
import { MAPS } from './config/mapsConfig';
import HUD from './components/HUD';
import HomeScreen from './components/HomeScreen';
import LevelResultScreen from './components/LevelResultScreen';
import AuthModal from './components/AuthModal';
import { useGameShell } from './hooks/useGameShell';
import { useWorld } from './hooks/useWorld';
import { useFlightLoop } from './hooks/useFlightLoop';

export default function App() {
  const shell = useGameShell();

  const { world, worldRef } = useWorld({
    containerRef: shell.containerRef,
    selectedDrone: shell.selectedDrone,
    airframe: shell.airframe,
    skin: shell.skin,
    selectedMap: shell.selectedMap,
    setVisionMode: shell.setVisionMode,
    onToggleCamera: shell.toggleCamera,
  });

  useFlightLoop({
    world,
    worldRef,
    screenRef: shell.screenRef,
    modeRef: shell.modeRef,
    profileRef: shell.profileRef,
    campaignLevelRef: shell.campaignLevelRef,
    cameraModeRef: shell.cameraModeRef,
    gameRef: shell.gameRef,
    selectedMap: shell.selectedMap,
    grant: shell.grant,
    setCampaignState: shell.setCampaignState,
    setRunResult: shell.setRunResult,
    setScreen: shell.setScreen,
    setTelemetry: shell.setTelemetry,
    setCombatState: shell.setCombatState,
  });

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-gray-950 font-sans select-none">
      <div ref={shell.containerRef} className="absolute inset-0" />
      {shell.screen === 'game' && (
        <HUD
          telemetry={shell.telemetry}
          combatState={shell.combatState}
          selectedMap={shell.selectedMap}
          cameraMode={shell.cameraMode}
          visionMode={shell.visionMode}
          campaign={shell.campaignState}
          mode={shell.mode}
          coins={shell.profile.coins}
          onExit={shell.handleExit}
        />
      )}

      {shell.screen === 'home' && (
        <HomeScreen
          profile={shell.profile}
          drones={DRONES}
          maps={MAPS}
          selectedMap={shell.selectedMap}
          onSelectMap={shell.handleSelectMap}
          onDeploy={shell.handleDeploy}
          onBuy={shell.handleBuy}
          onEquip={shell.handleEquip}
          onUpgrade={shell.handleBuyUpgrade}
          onBuySkin={shell.handleBuySkin}
          onEquipSkin={shell.handleEquipSkin}
          onClose={() => shell.setScreen('game')}
          onReset={shell.handleReset}
          authUser={shell.authUser}
          syncStatus={shell.syncStatus}
          onOpenAuth={shell.handleAuthOpen}
          onLogout={shell.handleAuthLogout}
          defaultMode={shell.mode}
        />
      )}

      <AuthModal
        open={shell.authOpen}
        onClose={shell.handleAuthClose}
        onLogin={shell.handleAuthLogin}
        onRegister={shell.handleAuthRegister}
        choicePending={shell.authChoice}
        onChoice={shell.handleAuthChoice}
        guestProgress={shell.guestHasProgress}
      />

      {shell.screen === 'result' && (
        <LevelResultScreen
          result={shell.runResult}
          mapName={shell.selectedMap.name}
          onNext={shell.handleResultNext}
          onRetry={shell.handleResultRetry}
          onCommand={shell.handleResultCommand}
        />
      )}

      {shell.toast && (
        <div className="pointer-events-none absolute left-1/2 top-24 z-[60] -translate-x-1/2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-200">
          {shell.toast}
        </div>
      )}
    </div>
  );
}
