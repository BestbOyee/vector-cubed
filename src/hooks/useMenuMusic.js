import { useEffect, useRef } from 'react';
import { getMenuMusic } from '../audio/MenuMusic';

/**
 * Mounts the hangar score for as long as the home screen is up.
 *
 * Browsers only allow audio after a gesture, so the loop is armed with
 * one-shot pointer/key listeners and also attempted immediately (the player
 * usually arrives here by clicking). Leaving the home screen fades it out;
 * `EngineSound` owns the mission mix.
 */
export function useMenuMusic({ active, settings }) {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const blurredRef = useRef(false);

  useEffect(() => {
    if (!active) return undefined;
    const music = getMenuMusic();
    const current = settingsRef.current || {};
    music.setMix({ master: current.audioMaster, music: current.audioMusic });

    const unlock = () => {
      music.start().catch(() => {});
    };
    // Try now: sticky activation from the click that opened the menu usually
    // covers this, and a failure just leaves the gesture listeners armed.
    unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);

    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      music.stop();
    };
  }, [active]);

  useEffect(() => {
    const music = getMenuMusic();
    music.setMix({ master: settings.audioMaster, music: settings.audioMusic });
    music.setMuted(Boolean(settings.muteOnBlur && blurredRef.current));
  }, [settings.audioMaster, settings.audioMusic, settings.muteOnBlur]);

  useEffect(() => {
    const music = getMenuMusic();
    const onBlur = () => {
      blurredRef.current = true;
      if (settingsRef.current?.muteOnBlur) music.setMuted(true);
    };
    const onFocus = () => {
      blurredRef.current = false;
      music.setMuted(false);
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
}
