'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Cloud, Lock, ShieldCheck, AlertCircle, ArrowLeft, Eye, EyeOff } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [requiresTotp, setRequiresTotp] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          expectedRole: 'USER',
          ...(requiresTotp ? { totpCode } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        setLoading(false);
        return;
      }

      if (data.requiresTotp) {
        setRequiresTotp(true);
        setLoading(false);
        return;
      }

      router.push('/explorer');
    } catch {
      setError('Network error. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100 antialiased">
      <div className="w-full max-w-sm">
        <Link
          href="/"
          className="mb-6 inline-flex items-center gap-1.5 text-xs text-zinc-400 transition hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to NetCraft Cloud
        </Link>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-7">
          <div className="mb-6 flex items-center gap-2.5">
            <Cloud className="h-5 w-5 text-white" />
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white">User Sign In</h1>
              <p className="text-xs text-zinc-400">
                {requiresTotp
                  ? 'Enter your 6-digit 2FAS Authenticator code'
                  : 'Access your assigned cloud storage'}
              </p>
            </div>
          </div>

          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            {!requiresTotp ? (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white outline-none transition focus:border-zinc-600"
                    placeholder="Enter username"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-md border border-zinc-800 bg-zinc-950 py-2 pl-3 pr-9 text-sm text-white outline-none transition focus:border-zinc-600"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute right-2.5 top-2.5 text-zinc-500 hover:text-zinc-300"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  2FAS 6-Digit Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] text-white outline-none focus:border-zinc-600"
                  placeholder="000000"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-white py-2 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              {loading ? 'Verifying...' : requiresTotp ? 'Verify 2FA & Sign In' : 'Sign In'}
            </button>
          </form>

          <div className="mt-5 border-t border-zinc-800 pt-4 text-center text-xs text-zinc-500">
            Accounts are provisioned by an administrator.{' '}
            <Link href="/admin/login" className="text-zinc-300 hover:text-white hover:underline">
              Admin Portal
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
