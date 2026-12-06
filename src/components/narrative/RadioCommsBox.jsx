import React, { useEffect, useRef, useState } from 'react';
import { characterFor } from '../../game/narrative/characters';
import { playCommsClose, playCommsOpen } from '../../audio/RadioAudio';
import CharacterEmblem from './CharacterEmblem';

/**
 * In-flight radio strip.
 *
 * Presentation only: the queue is advanced by the flight loop, this component
 * subscribes for start/end changes and writes the typewriter and countdown
 * straight to the DOM in its own rAF (the HUD's lead pipper uses the same
 * pattern). It never takes pointer events, so combat input and flight lines
 * are untouched.
 *
 * `top-[92px]` sits just under the 340 px compass panel, which ends at ~84 px.
 * The box is deliberately outside the reticle band and below the compass tape.
 */

// Pseudo-random but fixed bar cadences: pure CSS, no JS tick per bar.
const BARS = [
  { duration: 0.62, delay: 0 },
  { duration: 0.86, delay: -0.18 },
  { duration: 0.48, delay: -0.34 },
  { duration: 0.74, delay: -0.09 },
  { duration: 0.57, delay: -0.46 },
  { duration: 0.94, delay: -0.22 },
  { duration: 0.52, delay: -0.61 },
  { duration: 0.71, delay: -0.13 },
];

const EXIT_MS = 180;

export default function RadioCommsBox({ queue = null, className = '' }) {
  const [message, setMessage] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const shownIdRef = useRef(null);
  const textRef = useRef(null);
  const caretRef = useRef(null);
  const barRef = useRef(null);

  useEffect(() => {
    if (!queue) return undefined;
    let exitTimer = 0;

    const apply = (view) => {
      if (view.message) {
        // A queued line re-emits the active message; only react to a new id.
        if (shownIdRef.current === view.message.id) return;
        window.clearTimeout(exitTimer);
        shownIdRef.current = view.message.id;
        setLeaving(false);
        setMessage(view.message);
        playCommsOpen();
        return;
      }
      if (!shownIdRef.current) return;
      shownIdRef.current = null;
      setLeaving(true);
      playCommsClose();
      exitTimer = window.setTimeout(() => {
        setMessage(null);
        setLeaving(false);
      }, EXIT_MS);
    };

    apply(queue.snapshot());
    const unsubscribe = queue.onChange(apply);
    return () => {
      unsubscribe();
      window.clearTimeout(exitTimer);
    };
  }, [queue]);

  // Typewriter + countdown at render rate, without a React commit per frame.
  useEffect(() => {
    if (!queue || !message) return undefined;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const snap = queue.snapshot();
      if (!snap.message || snap.message.id !== message.id) return;
      if (textRef.current) textRef.current.textContent = snap.visibleText;
      if (barRef.current) barRef.current.style.transform = `scaleX(${1 - snap.progress})`;
      if (caretRef.current) {
        // Visibility, not opacity: the blink keyframes own opacity.
        caretRef.current.style.visibility = snap.typed < message.text.length ? 'visible' : 'hidden';
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [queue, message]);

  if (!message) return null;
  const speaker = characterFor(message.speaker);
  if (!speaker) return null;

  return (
    <div
      className={`pointer-events-none absolute left-1/2 top-[92px] z-20 w-[min(540px,calc(100vw-1.5rem))] -translate-x-1/2 ${className}`}
    >
      <article
        key={message.id}
        data-radio-comms
        role="status"
        aria-live="polite"
        className={`radio-comms ${leaving ? 'radio-comms--out' : ''}`}
        style={{ borderColor: speaker.accent, '--radio-color': speaker.color }}
      >
        <div className="radio-comms__sweep" aria-hidden="true" />
        <div className="radio-comms__noise" aria-hidden="true" />

        <div className="relative flex items-stretch gap-3 px-3.5 pb-2.5 pt-2">
          <div className="flex shrink-0 items-center gap-2">
            <CharacterEmblem id={speaker.id} size={30} />
            <div
              className="radio-comms__bars"
              style={{ color: speaker.color }}
              aria-hidden="true"
            >
              {BARS.map((bar, index) => (
                <span
                  key={index}
                  className="radio-comms__bar"
                  style={{
                    animationDuration: `${bar.duration}s`,
                    animationDelay: `${bar.delay}s`,
                  }}
                />
              ))}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2 font-mono text-[9px] uppercase leading-none tracking-[0.16em]">
              <span className="truncate font-bold" style={{ color: speaker.color }}>
                {speaker.tag}
              </span>
              <span className="shrink-0 text-[8px] tracking-[0.1em] text-slate-500">
                [PRIORITY: {message.priorityLabel}]
              </span>
            </div>
            <p className="mt-1 min-h-[2.1em] font-mono text-xs leading-snug text-cyan-50/90">
              <span ref={textRef} />
              <span
                ref={caretRef}
                className="radio-comms__caret"
                style={{ color: speaker.color }}
                aria-hidden="true"
              >
                ▍
              </span>
            </p>
          </div>
        </div>

        <div className="h-[2px] w-full bg-slate-800/80">
          <div
            ref={barRef}
            className="h-full origin-left"
            style={{ background: speaker.accent, transform: 'scaleX(1)' }}
          />
        </div>
      </article>
    </div>
  );
}
