import Link from 'next/link';
import {
  Cloud,
  ShieldCheck,
  HardDrive,
  UploadCloud,
  ArrowRightLeft,
  Lock,
  FolderKanban,
  ArrowRight,
  Check,
} from 'lucide-react';

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 antialiased selection:bg-zinc-800">
      {/* Minimal Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-white" />
            <span className="text-sm font-semibold tracking-tight text-white">NetCraft Cloud</span>
          </Link>

          <nav className="hidden items-center gap-7 text-xs font-medium text-zinc-400 md:flex">
            <a href="#features" className="transition hover:text-white">
              Features
            </a>
            <a href="#providers" className="transition hover:text-white">
              Multi-Cloud
            </a>
            <a href="#security" className="transition hover:text-white">
              Security
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/admin/login"
              className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-400 transition hover:text-white"
            >
              Admin
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-zinc-200"
            >
              Sign In
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Centered Minimal Hero with Full-Bleed Background Video */}
      <section className="relative overflow-hidden">
        <video
          autoPlay
          loop
          muted
          playsInline
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        >
          <source src="/197435-904825206_medium.mp4" type="video/mp4" />
        </video>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-zinc-950/60 via-zinc-950/50 to-zinc-950" />

        <div className="relative z-10 mx-auto max-w-4xl px-6 pb-20 pt-20 text-center md:pt-28">
        <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs text-zinc-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Multi-Cloud File Explorer &amp; Binary Storage
        </div>

        <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl md:text-6xl">
          One clean explorer for all your cloud storage.
        </h1>

        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400">
          Connect Cloudinary, Google Drive, Dropbox, and OneDrive into a single Windows-like file
          manager. Built for firmware images, archives, media, and everyday files with 2FAS
          authentication.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-md bg-white px-5 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-zinc-200"
          >
            Open File Explorer
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/admin/login"
            className="inline-flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800"
          >
            Administrator Portal
          </Link>
        </div>

        {/* Minimal Storage Pool Preview */}
        <div
          id="providers"
          className="mt-16 rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-left"
        >
          <div className="mb-4 flex items-center justify-between border-b border-zinc-800 pb-3 text-xs text-zinc-400">
            <span className="font-medium text-zinc-200">Connected Storage Pool</span>
            <span>AES-256-GCM Encrypted</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { name: 'Cloudinary', role: 'Firmware & Media CDN', status: 'Connected' },
              { name: 'Google Drive', role: 'OAuth 2.0 Workspace', status: 'Connected' },
              { name: 'Dropbox / OneDrive', role: 'Cross-Cloud Sync', status: 'Supported' },
            ].map((p) => (
              <div
                key={p.name}
                className="rounded-lg border border-zinc-800/80 bg-zinc-950 p-4"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white">{p.name}</span>
                  <span className="text-emerald-400">{p.status}</span>
                </div>
                <p className="mt-1.5 text-xs text-zinc-500">{p.role}</p>
              </div>
            ))}
          </div>
        </div>
        </div>
      </section>

      {/* Clean Feature Grid */}
      <section id="features" className="border-t border-zinc-900 py-20">
        <div className="mx-auto max-w-6xl px-6">
          <div className="mb-10 max-w-xl">
            <h2 className="text-2xl font-semibold tracking-tight text-white">
              Everything you need, nothing in the way.
            </h2>
            <p className="mt-2 text-sm text-zinc-400">
              Every action maps directly to real provider APIs and an indexed virtual filesystem.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: FolderKanban,
                title: 'Windows-Like Explorer',
                desc: 'Nested folders, grid and list views, sorting, breadcrumbs, starring, trash/restore, and unified search.',
              },
              {
                icon: UploadCloud,
                title: 'Direct Binary Uploads',
                desc: 'Streamed uploads with destination selection, quota enforcement, and direct CDN delivery.',
              },
              {
                icon: ArrowRightLeft,
                title: 'Cross-Provider Transfers',
                desc: 'Transfer files between Cloudinary, Google Drive, Dropbox, and OneDrive with job tracking.',
              },
              {
                icon: HardDrive,
                title: 'Live Storage Analytics',
                desc: 'Provider-reported quotas, file-type distribution, and largest-file breakdown.',
              },
              {
                icon: Lock,
                title: '2FAS Authenticator TOTP',
                desc: 'Unique per-user TOTP secrets with QR provisioning, replay protection, and Argon2id hashing.',
              },
              {
                icon: ShieldCheck,
                title: 'Admin Governance',
                desc: 'Provision users, set quotas, rotate Cloudinary credentials, and inspect audit logs.',
              },
            ].map((f) => (
              <div
                key={f.title}
                className="rounded-lg border border-zinc-800/80 bg-zinc-900/30 p-5 transition hover:border-zinc-700"
              >
                <f.icon className="h-5 w-5 text-zinc-200" />
                <h3 className="mt-3 text-sm font-medium text-white">{f.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security & Formats */}
      <section id="security" className="border-t border-zinc-900 py-16">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 md:grid-cols-2">
          <div>
            <h3 className="text-lg font-semibold text-white">Built for binaries &amp; media</h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              Cloudinary raw resources and multi-cloud adapters preserve original binary payloads
              without unwanted transformations.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5 text-xs text-zinc-300">
              {[
                'Firmware (.bin, .img, .iso)',
                'Android (.apk)',
                'Archives (.zip, .rar, .7z)',
                'Scripts (.sh, .py, .ts)',
                'Documents (.pdf, .docx)',
                'Media (.png, .mp4, .wav)',
              ].map((fmt) => (
                <div key={fmt} className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{fmt}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-6">
            <h3 className="text-sm font-semibold text-white">Zero-Trust Credential Handling</h3>
            <ul className="mt-3 space-y-2 text-xs text-zinc-400">
              <li>• Argon2id password hashing and HTTP-only, SameSite=Lax session cookies.</li>
              <li>• AES-256-GCM encryption for Cloudinary API secrets and OAuth tokens.</li>
              <li>• No self-signup: all user accounts are provisioned by an administrator.</li>
              <li>• Strict server-side ownership checks on every file and folder operation.</li>
            </ul>
          </div>
        </div>
      </section>

      <footer className="border-t border-zinc-900 py-8 text-center text-xs text-zinc-500">
        NetCraft Cloud — Secure Multi-Cloud File Management
      </footer>
    </div>
  );
}
