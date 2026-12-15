import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Cloud,
  KeyRound,
  LogIn,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import { isDevCredentials } from '../game/devMode';

const ERROR_COPY = {
  CALLSIGN_TAKEN: 'CALLSIGN ALREADY REGISTERED',
  INVALID_CALLSIGN: 'CALLSIGN MUST BE 3–16 LETTERS, NUMBERS OR _',
  PASSWORD_TOO_SHORT: 'PASSWORD MUST BE AT LEAST 6 CHARACTERS',
  PASSWORD_TOO_LONG: 'PASSWORD MUST BE 72 CHARACTERS OR FEWER',
  INVALID_CREDENTIALS: 'INVALID CALLSIGN OR PASSWORD',
  SERVER_OFFLINE: 'AUTH SERVER OFFLINE — RUN `npm run server`',
  SERVER_ERROR: 'SERVER ERROR — TRY AGAIN',
  AUTH_REQUIRED: 'SESSION EXPIRED — SIGN IN AGAIN',
  INVALID_TOKEN: 'SESSION EXPIRED — SIGN IN AGAIN',
};

function errorLabel(code) {
  return ERROR_COPY[code] || 'LINK FAILED — TRY AGAIN';
}

export default function AuthModal({
  open,
  onClose,
  onLogin,
  onRegister,
  choicePending,
  onChoice,
  guestProgress = false,
}) {
  const [callsign, setCallsign] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword('');
    setSubmitting(false);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.code === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const submit = async (action) => {
    const pilot = callsign.trim();
    // The local DEV account is intentionally exempt from the normal password
    // length rule; it never reaches the auth server. It is also only valid in
    // a development build, so this is false in a release bundle.
    const devLogin = isDevCredentials(pilot, password);
    if (pilot.length < 3 || pilot.length > 16) {
      setError('INVALID_CALLSIGN');
      return;
    }
    if (!devLogin && password.length < 6) {
      setError('PASSWORD_TOO_SHORT');
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = action === 'login'
      ? await onLogin(pilot, password)
      : await onRegister(pilot, password);
    setSubmitting(false);
    if (!result?.ok) {
      setError(result?.error || 'SERVER_ERROR');
      return;
    }
    // A successful registration with local progress leaves the modal open for
    // the upload/start-fresh choice; the parent closes it otherwise.
    setPassword('');
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md">
      <div className="hud-panel hud-cut relative w-[min(460px,94vw)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-cyan-500/20 bg-cyan-500/5 px-5 py-3">
          <span className="flex items-center gap-2 font-mono text-[10px] font-black uppercase tracking-[0.24em] text-cyan-300">
            <ShieldCheck className="h-4 w-4" /> Pilot Link
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded border border-slate-700 bg-slate-900/70 p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white disabled:opacity-40"
            aria-label="Close account dialog"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="px-5 pb-5 pt-4">
          {choicePending ? (
            <>
              <div className="flex items-center gap-2 font-mono text-[11px] font-black uppercase tracking-[0.16em] text-amber-300">
                <AlertTriangle className="h-4 w-4" /> Local progress detected
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                This device has guest Scrap, unlocks or campaign records. Upload that save to your
                new account so nothing is lost, or discard it and start from the fresh cloud save.
              </p>
              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => onChoice('upload')}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 py-2.5 font-mono text-[10px] font-black uppercase tracking-[0.18em] text-gray-950 transition-colors hover:bg-cyan-400"
                >
                  <Cloud className="h-4 w-4" /> Upload local progress
                </button>
                <button
                  type="button"
                  onClick={() => onChoice('fresh')}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300 transition-colors hover:bg-slate-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Start fresh
                </button>
              </div>
              <p className="mt-3 text-center font-mono text-[8px] uppercase tracking-[0.16em] text-slate-600">
                Guest save stays available if you log out
              </p>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.18em] text-slate-500">
                <Cloud className="h-3 w-3 text-cyan-400" />
                Callsign + password only
                <span className="ml-auto text-slate-600">No email</span>
              </div>

              <form
                className="mt-4 space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!submitting) submit('login');
                }}
              >
                <label className="block">
                  <span className="font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    Pilot callsign
                  </span>
                  <span className="mt-1 flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 focus-within:border-cyan-500/60">
                    <UserRound className="h-3.5 w-3.5 text-cyan-400" />
                    <input
                      value={callsign}
                      onChange={(event) => setCallsign(event.target.value)}
                      maxLength={16}
                      autoFocus
                      autoComplete="username"
                      spellCheck={false}
                      placeholder="STRAY_01"
                      className="w-full bg-transparent font-mono text-sm font-bold uppercase tracking-wider text-slate-100 outline-none placeholder:text-slate-700"
                    />
                  </span>
                </label>

                <label className="block">
                  <span className="font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    Password
                  </span>
                  <span className="mt-1 flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 focus-within:border-cyan-500/60">
                    <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
                    <input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      maxLength={72}
                      autoComplete="current-password"
                      placeholder="••••••••"
                      className="w-full bg-transparent font-mono text-sm font-bold text-slate-100 outline-none placeholder:text-slate-700"
                    />
                  </span>
                </label>

                {error && (
                  <div className="flex items-start gap-1.5 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 font-mono text-[9px] font-bold uppercase tracking-wider text-red-300">
                    <AlertTriangle className="mt-px h-3 w-3 shrink-0" /> {errorLabel(error)}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 py-2.5 font-mono text-[10px] font-black uppercase tracking-[0.16em] text-gray-950 transition-colors hover:bg-cyan-400 disabled:cursor-wait disabled:opacity-60"
                  >
                    <LogIn className="h-3.5 w-3.5" /> {submitting ? 'Linking' : 'Sign in'}
                  </button>
                  <button
                    type="button"
                    onClick={() => !submitting && submit('register')}
                    disabled={submitting}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-2.5 font-mono text-[10px] font-black uppercase tracking-[0.16em] text-cyan-200 transition-colors hover:bg-cyan-500/20 disabled:cursor-wait disabled:opacity-60"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> Create
                  </button>
                </div>
              </form>

              <p className="mt-3 text-center font-mono text-[8px] leading-relaxed uppercase tracking-[0.14em] text-slate-600">
                {guestProgress
                  ? 'Guest progress on this device will be offered for upload after registration.'
                  : 'Passwords are bcrypt-hashed; the server stores only your profile JSON.'}
              </p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
