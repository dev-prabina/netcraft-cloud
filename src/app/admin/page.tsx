'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Cloud,
  Users,
  Files,
  Folder,
  HardDrive,
  ShieldAlert,
  Plus,
  Search,
  LogOut,
  RefreshCw,
  KeyRound,
  Ban,
  CheckCircle,
  Trash2,
  QrCode,
  Activity,
  X,
} from 'lucide-react';

interface OverviewData {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  totalFiles: number;
  totalFolders: number;
  totalStorageBytes: number;
  totalAccounts: number;
  providerStats: Record<string, { count: number; connected: number; errors: number }>;
}

interface AdminUser {
  id: string;
  username: string;
  status: string;
  totpEnabled: boolean;
  totpVerified: boolean;
  storageQuotaBytes: number;
  maxFileSizeBytes: number;
  usedBytes: number;
  fileCount: number;
  folderCount: number;
  accountCount: number;
  lastLoginAt: string | null;
  createdAt: string;
}

interface AuditItem {
  id: string;
  action: string;
  details: string | null;
  ipAddress: string | null;
  createdAt: string;
  user: { username: string } | null;
}

interface DbHealth {
  connected: boolean;
  logicalSizeMib: number | null;
  remainingBudgetMib: number | null;
  percentUsed: number | null;
  collections: number | null;
  indexes: number | null;
  objects: number | null;
  protectionMode: string;
  estimatedIncomingBytes: number;
  estimatedOutgoingBytes: number;
  estimatedOpsPerSec: number;
  checkedAt: string;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

export default function AdminDashboard() {
  const router = useRouter();
  const [tab, setTab] = useState<'users' | 'audit' | 'db'>('users');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [dbHealth, setDbHealth] = useState<DbHealth | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  // Create User Modal
  const [showCreate, setShowCreate] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [quotaGb, setQuotaGb] = useState(0);
  const [maxFileMb, setMaxFileMb] = useState(0);
  const [allowedTypes, setAllowedTypes] = useState('*');
  const [cloudName, setCloudName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  // 2FA QR Modal
  const [qrModal, setQrModal] = useState<{
    username: string;
    secret: string;
    qrDataUrl: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await fetch('/api/auth/me');
      if (!meRes.ok) {
        router.push('/admin/login');
        return;
      }
      const me = await meRes.json();
      if (me.role !== 'ADMIN') {
        router.push('/explorer');
        return;
      }

      const [ovRes, usersRes, auditRes, dbRes] = await Promise.all([
        fetch('/api/admin/overview'),
        fetch(`/api/admin/users?q=${encodeURIComponent(search)}&status=${statusFilter}`),
        fetch(`/api/admin/audit?q=${encodeURIComponent(search)}&limit=30`),
        fetch('/api/admin/db-health'),
      ]);
      if (ovRes.ok) setOverview(await ovRes.json());
      if (dbRes.ok) setDbHealth(await dbRes.json());
      if (usersRes.ok) {
        const uData = await usersRes.json();
        setUsers(uData.users || []);
      }
      if (auditRes.ok) {
        const aData = await auditRes.json();
        setAuditLogs(aData.logs || []);
      }
    } finally {
      setLoading(false);
    }
  }, [router, search, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const payload: Record<string, unknown> = {
        username: newUsername,
        password: newPassword,
        storageQuotaGb: Number(quotaGb),
        maxFileSizeMb: Number(maxFileMb),
        allowedFileTypes: allowedTypes || '*',
      };
      if (cloudName && apiKey && apiSecret) {
        payload.cloudinary = {
          name: 'Primary Cloudinary',
          cloudName,
          apiKey,
          apiSecret,
        };
      }

      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error || 'Failed to create user');
        setCreating(false);
        return;
      }

      setShowCreate(false);
      setQrModal({
        username: data.user.username,
        secret: data.totp.secret,
        qrDataUrl: data.totp.qrDataUrl,
      });
      setNewUsername('');
      setNewPassword('');
      setCloudName('');
      setApiKey('');
      setApiSecret('');
      loadData();
    } catch {
      setCreateError('Network error');
    } finally {
      setCreating(false);
    }
  }

  async function handleUserAction(id: string, action: string, extra?: Record<string, unknown>) {
    const res = await fetch(`/api/admin/users/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...extra }),
    });
    const data = await res.json();
    if (res.ok && data.totp) {
      const u = users.find((x) => x.id === id);
      setQrModal({
        username: u?.username || 'User',
        secret: data.totp.secret,
        qrDataUrl: data.totp.qrDataUrl,
      });
    }
    loadData();
  }

  async function handleDeleteUser(id: string, username: string) {
    if (!confirm(`Permanently delete user "${username}" and all their metadata?`)) return;
    await fetch(`/api/admin/users/${id}`, { method: 'DELETE' });
    loadData();
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-5 w-5 text-white" />
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-white">
                NetCraft Cloud Admin
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={loadData}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-400 transition hover:bg-zinc-900 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {/* Overview Cards */}
        {overview && (
          <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Registered Users</span>
                <Users className="h-4 w-4 text-zinc-200" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">{overview.totalUsers}</div>
              <div className="mt-1 text-xs text-zinc-500">
                {overview.activeUsers} active Â· {overview.suspendedUsers} suspended
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Files &amp; Folders</span>
                <Files className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">{overview.totalFiles}</div>
              <div className="mt-1 flex items-center gap-1 text-xs text-zinc-500">
                <Folder className="h-3 w-3" /> {overview.totalFolders} folders
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Total Storage Used</span>
                <HardDrive className="h-4 w-4 text-indigo-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">
                {formatBytes(overview.totalStorageBytes)}
              </div>
              <div className="mt-1 text-xs text-zinc-500">
                Across {overview.totalAccounts} connected accounts
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Provider Health</span>
                <ShieldAlert className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-2 text-sm font-medium text-zinc-200">
                {Object.keys(overview.providerStats).length === 0
                  ? 'No accounts connected'
                  : Object.entries(overview.providerStats)
                      .map(([p, s]) => `${p}: ${s.connected}/${s.count}`)
                      .join(' Â· ')}
              </div>
              <div className="mt-1 text-xs text-zinc-500">Real-time connection status</div>
            </div>
          </div>
        )}

        {/* Tabs & Controls */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-2 rounded-lg border border-zinc-800 bg-zinc-900 p-1">
            <button
              onClick={() => setTab('users')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium transition ${
                tab === 'users' ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Users ({users.length})
            </button>
            <button
              onClick={() => setTab('audit')}
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-medium transition ${
                tab === 'audit' ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Audit Logs
            </button>
            <button
              onClick={() => setTab('db')}
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-medium transition ${
                tab === 'db' ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              MongoDB M0
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                className="rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-zinc-600"
              />
            </div>

            {tab === 'users' && (
              <>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 outline-none"
                >
                  <option value="">All Statuses</option>
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                  <option value="DISABLED">Disabled</option>
                </select>

                <button
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-zinc-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create User
                </button>
              </>
            )}
          </div>
        </div>

        {/* Users Table */}
        {tab === 'db' ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
              <div className="text-xs text-zinc-400">Connection &amp; Protection Mode</div>
              <div className="mt-2 text-lg font-semibold text-white">
                {dbHealth?.connected ? 'Connected (MongoDB)' : 'Disconnected'}
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                Mode: <span className="font-mono text-white">{dbHealth?.protectionMode || 'UNAVAILABLE'}</span>
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
              <div className="text-xs text-zinc-400">Logical Size (M0 Limit: 512 MiB)</div>
              <div className="mt-2 text-lg font-semibold text-white">
                {dbHealth?.logicalSizeMib !== null && dbHealth?.logicalSizeMib !== undefined
                  ? `${dbHealth.logicalSizeMib} MiB (${dbHealth.percentUsed}%)`
                  : 'Unavailable'}
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                Remaining: {dbHealth?.remainingBudgetMib ?? '—'} MiB
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
              <div className="text-xs text-zinc-400">Collections &amp; Indexes</div>
              <div className="mt-2 text-lg font-semibold text-white">
                {dbHealth?.collections ?? '—'} collections · {dbHealth?.indexes ?? '—'} indexes
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                Est. Ops/s: {dbHealth?.estimatedOpsPerSec ?? 0} / 50 target
              </div>
            </div>
          </div>
        ) : tab === 'users' ? (
          <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900/40">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 bg-zinc-900 text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">2FA</th>
                  <th className="px-4 py-3 font-medium">Storage</th>
                  <th className="px-4 py-3 font-medium">Files / Clouds</th>
                  <th className="px-4 py-3 font-medium">Last Login</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                      No users found. Click &ldquo;Create User&rdquo; to provision an account.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id} className="hover:bg-zinc-800/30">
                      <td className="px-4 py-3 font-medium text-white">{u.username}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            u.status === 'ACTIVE'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        {u.totpVerified ? 'Verified' : 'Pending'}
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        {formatBytes(u.usedBytes)} /{' '}
                        {u.storageQuotaBytes === 0 ? 'Unlimited' : formatBytes(u.storageQuotaBytes)}
                      </td>
                      <td className="px-4 py-3 text-zinc-400">
                        {u.fileCount} files Â· {u.accountCount} clouds
                      </td>
                      <td className="px-4 py-3 text-zinc-400">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'Never'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          <button
                            title="Reset 2FA"
                            onClick={() => handleUserAction(u.id, 'RESET_2FA')}
                            className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                          </button>
                          <button
                            title="Revoke Sessions"
                            onClick={() => handleUserAction(u.id, 'REVOKE_SESSIONS')}
                            className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-amber-400"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          {u.status === 'ACTIVE' ? (
                            <button
                              title="Suspend User"
                              onClick={() =>
                                handleUserAction(u.id, 'SET_STATUS', { status: 'SUSPENDED' })
                              }
                              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-amber-400"
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              title="Reactivate User"
                              onClick={() =>
                                handleUserAction(u.id, 'SET_STATUS', { status: 'ACTIVE' })
                              }
                              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-emerald-400"
                            >
                              <CheckCircle className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            title="Delete User"
                            onClick={() => handleDeleteUser(u.id, u.username)}
                            className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          /* Audit Logs Table */
          <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900/40">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 bg-zinc-900 text-zinc-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">IP Address</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-zinc-800/30">
                    <td className="px-4 py-3 text-zinc-400">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-mono text-zinc-200">{log.action}</td>
                    <td className="px-4 py-3 text-zinc-200">{log.user?.username || 'System'}</td>
                    <td className="px-4 py-3 text-zinc-400">{log.ipAddress || '-'}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-zinc-400">
                      {log.details || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {/* Create User Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Create User &amp; Provision 2FA</h2>
              <button onClick={() => setShowCreate(false)} className="text-zinc-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            {createError && (
              <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-zinc-400">Username</label>
                  <input
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                    placeholder="alice"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Initial Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                    placeholder="Min 8 chars"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-zinc-400">Quota (GB, 0 = Unlimited)</label>
                  <input
                    type="number"
                    min={0}
                    value={quotaGb}
                    onChange={(e) => setQuotaGb(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Max File (MB, 0 = Unlimited)</label>
                  <input
                    type="number"
                    min={0}
                    value={maxFileMb}
                    onChange={(e) => setMaxFileMb(Number(e.target.value))}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Allowed Types</label>
                  <input
                    value={allowedTypes}
                    onChange={(e) => setAllowedTypes(e.target.value)}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                    placeholder="* or bin,zip"
                  />
                </div>
              </div>

              <div className="border-t border-zinc-800 pt-3">
                <p className="mb-2 font-medium text-zinc-300">
                  Initial Cloudinary Credentials (Optional â€” can be added later)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    value={cloudName}
                    onChange={(e) => setCloudName(e.target.value)}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                    placeholder="Cloud Name"
                  />
                  <input
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                    placeholder="API Key"
                  />
                  <input
                    type="password"
                    value={apiSecret}
                    onChange={(e) => setApiSecret(e.target.value)}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                    placeholder="API Secret"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-zinc-800 px-4 py-2 text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-white text-zinc-950 px-4 py-2 font-semibold text-slate-950 hover:bg-zinc-200 disabled:opacity-50"
                >
                  {creating ? 'Provisioning...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2FAS QR Code Modal */}
      {qrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-center shadow-2xl">
            <h3 className="text-base font-semibold text-white">
              2FAS Setup for {qrModal.username}
            </h3>
            <p className="mt-1 text-xs text-zinc-400">
              Scan this QR code with 2FAS Authenticator or enter the manual key below.
            </p>
            <div className="my-4 flex justify-center">
              <img
                src={qrModal.qrDataUrl}
                alt="2FAS QR Code"
                className="h-48 w-48 rounded-xl bg-white p-2"
              />
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-xs text-zinc-200 select-all">
              {qrModal.secret}
            </div>
            <button
              onClick={() => setQrModal(null)}
              className="mt-5 w-full rounded-lg bg-white text-zinc-950 py-2 text-xs font-semibold text-slate-950 hover:bg-zinc-200"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
