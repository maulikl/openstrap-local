import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { ApiError, getAuthToken, getStatus, setAuthToken, subscribeAuth } from '../lib/api';
import { useHealth } from '../lib/hooks';
import { Button } from './ui';

/**
 * Optional API bearer-token gate. When the backend reports `authRequired: false`
 * (the default) this renders children untouched with zero UI change. If the
 * backend requires a token or any request returns 401, a minimal unlock prompt
 * is shown and the token is stored locally for session persistence.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const health = useHealth();
  const qc = useQueryClient();
  const titleId = useId();

  const [tokenPresent, setTokenPresent] = useState<boolean>(() => Boolean(getAuthToken()));
  const [blocked, setBlocked] = useState(false);
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    return subscribeAuth(() => {
      setAuthToken(null);
      setTokenPresent(false);
      setBlocked(true);
      setError('Your token was rejected by the server. Enter it again to unlock.');
    });
  }, []);

  useEffect(() => {
    if (health.error instanceof ApiError && health.error.status === 401) {
      setTokenPresent(false);
      setBlocked(true);
    }
  }, [health.error]);

  const needsUnlock = blocked || (health.data?.authRequired === true && !tokenPresent);

  if (!needsUnlock) return <>{children}</>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) {
      setError('Enter the bearer token configured on the server.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setAuthToken(trimmed);
    try {
      await getStatus();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthToken(null);
        setTokenPresent(false);
        setBlocked(true);
        setError('That token was rejected by the server.');
        setSubmitting(false);
        return;
      }
      // Network/other errors: keep the token so the app can show its offline state.
    }
    setTokenPresent(true);
    setBlocked(false);
    setToken('');
    setSubmitting(false);
    void qc.invalidateQueries();
  };

  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center p-4">
      <div className="anim-in w-full max-w-[420px] overflow-hidden rounded-2xl border border-line bg-[#0B0F16] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]">
        <div className="border-b border-line px-5 py-5">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-emerald/25 bg-emerald/10 text-emerald">
              <Lock size={17} />
            </span>
            <div>
              <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-faint">OpenStrap Local</p>
              <h1 id={titleId} className="mt-0.5 text-[16px] font-semibold tracking-[-0.01em] text-ink">
                Unlock this local server
              </h1>
            </div>
          </div>
          <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
            This backend is configured to require an API bearer token. The token is stored only in this browser and
            sent to your local OpenStrap server.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3 px-5 py-5" aria-labelledby={titleId}>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Bearer token</span>
            <div className="relative">
              <KeyRound size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste API token"
                autoComplete="current-password"
                autoFocus
                className="field pl-8 font-mono text-[12px]"
                aria-label="Bearer token"
              />
            </div>
          </label>

          {error ? (
            <p className="rounded-lg border border-rose/25 bg-rose/[0.06] px-3 py-2 text-[11px] leading-relaxed text-rose" role="alert">
              {error}
            </p>
          ) : null}

          <Button type="submit" variant="primary" className="w-full" loading={submitting} icon={<ShieldCheck size={14} />}>
            Unlock
          </Button>

          <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-faint">
            <ShieldCheck size={10} className="mt-0.5 shrink-0" />
            Set the token in the server environment (for example <span className="font-mono">OPENSTRAP_API_TOKEN</span>).
            When auth is disabled this prompt never appears.
          </p>
        </form>
      </div>
    </div>
  );
}
