import React, { Suspense, lazy } from 'react';
import { DRONES } from './config/dronesConfig';
import { MAPS } from './config/mapsConfig';
import HomeScreen from './components/HomeScreen';
import LevelResultScreen from './components/LevelResultScreen';
import BattleRoyaleResultScreen from './components/BattleRoyaleResultScreen';
import AuthModal from './components/AuthModal';
import DevPanel from './components/DevPanel';
import { APP_STATES, useGameShell } from './hooks/useGameShell';
import { DEV_TOOLS_ENABLED } from './game/devMode';
import { useMenuMusic } from './hooks/useMenuMusic';

// The world — three.js, all ten map modules and the flight loop — is only
// reachable through GameSession, so it loads on deploy instead of on the home
// screen. The entry chunk used to be 1.5 MB of eager three.js.
const GameSession = lazy(() => import('./components/GameSession'));

export default function App() {
  const shell = useGameShell();
  const onHome = shell.appState === APP_STATES.MENU || shell.appState === APP_STATES.HANGAR;
  const inSession =
    shell.appState === APP_STATES.PLAYING || shell.appState === APP_STATES.PAUSED;

  useMenuMusic({ active: onHome, settings: shell.settings });

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-gray-950 font-sans select-none">
      {inSession && shell.run && (
        <Suspense
          fallback={
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-gray-950">
              <span className="font-mono text-[10px] font-black uppercase tracking-[0.32em] text-cyan-400">
                Spooling airframe
              </span>
              <span className="font-mono text-[9px] uppercase tracking-wider text-slate-600">
                {shell.run.mode === 'battleRoyale' ? 'Linking the ion ring' : 'Loading the arena'}
              </span>
            </div>
          }
        >
          <GameSession key={shell.run.id} shell={shell} run={shell.run} />
        </Suspense>
      )}

      {onHome && (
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
          onReset={shell.handleReset}
          authUser={shell.authUser}
          syncStatus={shell.syncStatus}
          onOpenAuth={shell.handleAuthOpen}
          onLogout={shell.handleAuthLogout}
          onOpenDevTools={shell.handleDevOpen}
          settings={shell.settings}
          onUpdateSettings={shell.updateSettings}
          onUpdateBinding={shell.updateBinding}
          onResetBindings={shell.resetBindings}
          onApplyGraphicsPreset={shell.selectGraphicsPreset}
          onExportProfile={shell.handleExportProfile}
          onImportProfile={shell.handleImportProfile}
          defaultMode={shell.mode}
          tab={shell.homeTab}
          onTabChange={shell.handleHomeTab}
          battleRoyale={shell.battleRoyale}
          onBattleRoyaleCreate={shell.battleRoyale.createRoom}
          onBattleRoyaleJoin={shell.battleRoyale.joinRoom}
          onBattleRoyaleLeave={shell.battleRoyale.leaveRoom}
          onBattleRoyaleStart={shell.battleRoyale.startMatch}
          daily={shell.daily}
          onDeployDaily={shell.handleDeployDaily}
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

      {DEV_TOOLS_ENABLED && shell.devMode && (
        <DevPanel
          open={shell.devOpen}
          onClose={shell.handleDevClose}
          invulnerable={shell.devInvulnerable}
          timeScale={shell.devTimeScale}
          onToggleInvulnerable={shell.handleDevToggleInvulnerable}
          onTimeScale={shell.handleDevTimeScale}
          onTopUpScrap={shell.handleDevTopUp}
          onSkipWave={shell.handleDevSkipWave}
          onSpawnBoss={shell.handleDevSpawnBoss}
          onTeleport={shell.handleDevTeleport}
          onLevelJump={shell.handleDevLevelJump}
          freeCamera={shell.devFreeCamera}
          onToggleFreeCamera={shell.handleDevToggleFreeCamera}
          canControlMission={inSession}
          scrap={shell.profile.scrap}
        />
      )}

      {shell.appState === APP_STATES.GAME_OVER &&
        (shell.runResult?.mode === 'battleRoyale' ? (
          <BattleRoyaleResultScreen
            result={shell.runResult}
            mapName={shell.selectedMap.name}
            onCommand={shell.handleResultCommand}
          />
        ) : (
          <LevelResultScreen
            result={shell.runResult}
            mapName={shell.selectedMap.name}
            onNext={shell.handleResultNext}
            onRetry={shell.handleResultRetry}
            onCommand={shell.handleResultCommand}
          />
        ))}

      {shell.toast && (
        <div className="pointer-events-none absolute left-1/2 top-24 z-[60] -translate-x-1/2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-200">
          {shell.toast}
        </div>
      )}
    </div>
  );
}
