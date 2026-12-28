'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  Cloud,
  Folder,
  File,
  FileImage,
  FileVideo,
  FileAudio,
  FileArchive,
  FileCode,
  FileText,
  Star,
  Trash2,
  Clock,
  HardDrive,
  BarChart3,
  ArrowRightLeft,
  UploadCloud,
  FolderPlus,
  Search,
  LayoutGrid,
  List,
  Download,
  RefreshCw,
  LogOut,
  ChevronRight,
  ArrowUp,
  Share2,
  RotateCcw,
  Plus,
  CheckCircle2,
  X,
  MoreVertical,
  Menu,
  FolderUp,
} from 'lucide-react';
import JSZip from 'jszip';

interface StorageAccount {
  id: string;
  provider: 'CLOUDINARY' | 'GOOGLE_DRIVE' | 'DROPBOX' | 'ONEDRIVE';
  name: string;
  accountIdentifier: string | null;
  isDefault: boolean;
  status: string;
  quotaTotalBytes: number | null;
  quotaUsedBytes: number | null;
  quotaAvailableBytes: number | null;
  lastSyncedAt: string | null;
  fileCount: number;
}

interface FolderItem {
  id: string;
  name: string;
  parentId: string | null;
  storageAccount: { id: string; name: string; provider: string };
  _count: { files: number; children: number };
}

interface FileItem {
  id: string;
  name: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  isStarred: boolean;
  isTrashed: boolean;
  updatedAt: string;
  storageAccount: { id: string; name: string; provider: string };
}

interface AnalyticsData {
  totalUsedBytes: number;
  totalAvailableBytes: number | null;
  totalCapacityBytes: number | null;
  userQuotaBytes: number;
  trackedBytes: number;
  byProvider: Record<string, { used: number; total: number; count: number }>;
  byType: Record<string, { count: number; bytes: number }>;
  largestFiles: { id: string; name: string; sizeBytes: number; extension: string }[];
}

interface TransferJob {
  id: string;
  fileName: string;
  totalBytes: number;
  transferredBytes: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return 'Unavailable';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

function getFileIcon(mime: string, ext: string) {
  if (mime.startsWith('image/')) return <FileImage className="h-5 w-5 text-sky-400" />;
  if (mime.startsWith('video/')) return <FileVideo className="h-5 w-5 text-purple-400" />;
  if (mime.startsWith('audio/')) return <FileAudio className="h-5 w-5 text-pink-400" />;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext.toLowerCase()))
    return <FileArchive className="h-5 w-5 text-amber-400" />;
  if (['bin', 'img', 'iso', 'apk', 'sh', 'py', 'ts', 'js', 'json'].includes(ext.toLowerCase()))
    return <FileCode className="h-5 w-5 text-emerald-400" />;
  if (mime.includes('pdf') || mime.includes('text'))
    return <FileText className="h-5 w-5 text-rose-400" />;
  return <File className="h-5 w-5 text-slate-400" />;
}

export default function ExplorerPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [section, setSection] = useState<
    'drives' | 'all' | 'recent' | 'starred' | 'trash' | 'accounts' | 'analytics' | 'transfers'
  >('drives');
  const [activeDriveId, setActiveDriveId] = useState<string | null>(null);
  const [driveMenuId, setDriveMenuId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'date' | 'type'>('name');
  const [search, setSearch] = useState('');

  const [folderStack, setFolderStack] = useState<{ id: string | null; name: string }[]>([
    { id: null, name: 'My Files' },
  ]);
  const currentFolderId = folderStack[folderStack.length - 1]?.id ?? null;

  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [accounts, setAccounts] = useState<StorageAccount[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [transfers, setTransfers] = useState<TransferJob[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<
    {
      id: string;
      file: File;
      fileName: string;
      sizeBytes: number;
      stage: 'PREPARING' | 'UPLOADING' | 'VERIFYING' | 'COMPLETED' | 'FAILED';
      percent: number;
      elapsedSec: number;
      etaSec: number | null;
      error?: string;
    }[]
  >([]);
  const [statusMsg, setStatusMsg] = useState('');

  // Connect Account Modal
  const [showConnect, setShowConnect] = useState(false);
  const [connProvider, setConnProvider] = useState<
    'CLOUDINARY' | 'GOOGLE_DRIVE' | 'DROPBOX' | 'ONEDRIVE'
  >('CLOUDINARY');
  const [connName, setConnName] = useState('');
  const [connCloudName, setConnCloudName] = useState('');
  const [connApiKey, setConnApiKey] = useState('');
  const [connApiSecret, setConnApiSecret] = useState('');
  const [connToken, setConnToken] = useState('');
  const [connError, setConnError] = useState('');

  // Transfer Modal
  const [transferFile, setTransferFile] = useState<FileItem | null>(null);
  const [targetAccId, setTargetAccId] = useState('');

  const loadAccounts = useCallback(async () => {
    const res = await fetch('/api/storage/accounts');
    if (res.status === 401) {
      router.push('/login');
      return;
    }
    if (res.ok) {
      const data = await res.json();
      setAccounts(data.accounts || []);
      if (!selectedAccountId && data.accounts?.length > 0) {
        const def = data.accounts.find((a: StorageAccount) => a.isDefault) || data.accounts[0];
        setSelectedAccountId(def.id);
      }
    }
  }, [router, selectedAccountId]);

  const loadFiles = useCallback(async () => {
    if (['drives', 'accounts', 'analytics', 'transfers'].includes(section)) return;
    const params = new URLSearchParams({
      view: section,
      sortBy,
      ...(activeDriveId ? { accountId: activeDriveId } : {}),
      ...(currentFolderId ? { folderId: currentFolderId } : {}),
      ...(search ? { q: search } : {}),
    });
    const res = await fetch(`/api/files?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setFolders(data.folders || []);
      setFiles(data.files || []);
    }
  }, [section, sortBy, activeDriveId, currentFolderId, search]);

  const loadAnalytics = useCallback(async () => {
    const res = await fetch('/api/storage/analytics');
    if (res.ok) setAnalytics(await res.json());
  }, []);

  const loadTransfers = useCallback(async () => {
    const res = await fetch('/api/transfers');
    if (res.ok) {
      const data = await res.json();
      setTransfers(data.transfers || []);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  useEffect(() => {
    loadFiles();
    if (section === 'analytics') loadAnalytics();
    if (section === 'transfers') loadTransfers();
  }, [section, loadFiles, loadAnalytics, loadTransfers]);

  async function uploadSingleItem(itemId: string, file: File, targetFolderId?: string | null) {
    const destFolderId = targetFolderId !== undefined ? targetFolderId : currentFolderId;
    const startedAt = Date.now();
    setUploadQueue((q) =>
      q.map((it) =>
        it.id === itemId
          ? { ...it, stage: 'UPLOADING', percent: 0, elapsedSec: 0, etaSec: null, error: undefined }
          : it
      )
    );

    try {
      // 1. Request signed upload authorization
      const signRes = await fetch('/api/files/upload/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          sizeBytes: file.size,
          mimeType: file.type || 'application/octet-stream',
          storageAccountId: selectedAccountId || undefined,
          folderId: destFolderId,
        }),
      });
      const signData = await signRes.json();
      if (!signRes.ok) {
        throw new Error(signData.error || `Authorization failed (${signRes.status})`);
      }

      if (signData.directUpload && signData.provider === 'CLOUDINARY') {
        const endpoint = `https://api.cloudinary.com/v1_1/${signData.cloudName}/${signData.resourceType}/upload`;
        const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB chunks
        const uniqueUploadId = `nc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
        let finalCloudRes: Record<string, unknown> | null = null;

        for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
          const start = chunkIdx * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunk = totalChunks > 1 ? file.slice(start, end) : file;

          finalCloudRes = await new Promise<Record<string, unknown>>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', endpoint);
            if (totalChunks > 1) {
              xhr.setRequestHeader('X-Unique-Upload-Id', uniqueUploadId);
              xhr.setRequestHeader('Content-Range', `bytes ${start}-${end - 1}/${file.size}`);
            }

            xhr.upload.onprogress = (ev) => {
              if (!ev.lengthComputable) return;
              const uploadedTotal = start + ev.loaded;
              const percent = Math.min(100, Math.round((uploadedTotal / file.size) * 100));
              const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
              const speed = uploadedTotal / elapsedSec;
              const etaSec =
                speed > 0 ? Math.max(0, Math.round((file.size - uploadedTotal) / speed)) : null;
              setUploadQueue((q) =>
                q.map((it) =>
                  it.id === itemId
                    ? {
                        ...it,
                        stage: percent >= 100 && chunkIdx === totalChunks - 1 ? 'VERIFYING' : 'UPLOADING',
                        percent,
                        elapsedSec,
                        etaSec,
                      }
                    : it
                )
              );
            };

            xhr.onload = () => {
              try {
                const resJson = JSON.parse(xhr.responseText);
                if (xhr.status >= 200 && xhr.status < 300) {
                  resolve(resJson);
                } else {
                  reject(
                    new Error(
                      resJson?.error?.message ||
                        `Provider rejected upload (${xhr.status})`
                    )
                  );
                }
              } catch {
                reject(new Error(`Invalid provider response (${xhr.status})`));
              }
            };
            xhr.onerror = () => reject(new Error('Network error during direct cloud upload'));

            const fd = new FormData();
            fd.append('file', chunk);
            fd.append('api_key', signData.apiKey);
            fd.append('timestamp', String(signData.timestamp));
            fd.append('signature', signData.signature);
            fd.append('folder', signData.folder);
            fd.append('public_id', signData.publicId);
            xhr.send(fd);
          });
        }

        if (!finalCloudRes || !finalCloudRes.public_id) {
          throw new Error('Cloudinary did not return a valid asset identifier');
        }
        if (totalChunks > 1 && finalCloudRes.done === false) {
          throw new Error('Chunked upload incomplete: final chunk was not confirmed by Cloudinary');
        }

        setUploadQueue((q) =>
          q.map((it) => (it.id === itemId ? { ...it, stage: 'VERIFYING', percent: 100 } : it))
        );

        const completeRes = await fetch('/api/files/upload/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storageAccountId: signData.storageAccountId,
            folderId: destFolderId,
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: Number(finalCloudRes.bytes || file.size),
            providerFileId: String(finalCloudRes.public_id),
            resourceType: String(finalCloudRes.resource_type || signData.resourceType),
            secureUrl: finalCloudRes.secure_url ? String(finalCloudRes.secure_url) : null,
            checksum: finalCloudRes.etag ? String(finalCloudRes.etag) : null,
          }),
        });
        const completeData = await completeRes.json();
        if (!completeRes.ok || !completeData.ok) {
          throw new Error(completeData.error || 'Failed to save file metadata');
        }

        setUploadQueue((q) =>
          q.map((it) => (it.id === itemId ? { ...it, stage: 'COMPLETED', percent: 100 } : it))
        );
        loadFiles();
        loadAccounts();
        return;
      }

      if (signData.directUpload && signData.provider === 'GOOGLE_DRIVE') {
        const CHUNK_SIZE = 16 * 1024 * 1024; // 16 MiB (64 x 256 KiB, aligned for Google Drive)
        const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
        let finalDriveRes: Record<string, unknown> | null = null;

        for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
          const start = chunkIdx * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunk = totalChunks > 1 ? file.slice(start, end) : file;

          finalDriveRes = await new Promise<Record<string, unknown>>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('PUT', signData.uploadUrl);
            xhr.setRequestHeader('Content-Range', `bytes ${start}-${end - 1}/${file.size}`);

            xhr.upload.onprogress = (ev) => {
              if (!ev.lengthComputable) return;
              const uploadedTotal = start + ev.loaded;
              const percent = Math.min(100, Math.round((uploadedTotal / file.size) * 100));
              const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
              const speed = uploadedTotal / elapsedSec;
              const etaSec =
                speed > 0 ? Math.max(0, Math.round((file.size - uploadedTotal) / speed)) : null;
              setUploadQueue((q) =>
                q.map((it) =>
                  it.id === itemId
                    ? {
                        ...it,
                        stage: percent >= 100 && chunkIdx === totalChunks - 1 ? 'VERIFYING' : 'UPLOADING',
                        percent,
                        elapsedSec,
                        etaSec,
                      }
                    : it
                )
              );
            };

            xhr.onload = () => {
              // Google Drive returns 308 Resume Incomplete for intermediate chunks, 200/201 for final chunk
              if (xhr.status === 308) {
                resolve({ incomplete: true });
                return;
              }
              if (xhr.status >= 200 && xhr.status < 300) {
                try {
                  resolve(JSON.parse(xhr.responseText));
                } catch {
                  reject(new Error('Invalid Google Drive response'));
                }
              } else {
                reject(new Error(`Google Drive upload failed (${xhr.status})`));
              }
            };
            xhr.onerror = () => reject(new Error('Network error during Google Drive upload'));
            xhr.send(chunk);
          });
        }

        if (!finalDriveRes || !finalDriveRes.id) {
          throw new Error('Google Drive did not return a valid file ID');
        }

        const completeRes = await fetch('/api/files/upload/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storageAccountId: signData.storageAccountId,
            folderId: destFolderId,
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: Number(finalDriveRes.size || file.size),
            providerFileId: String(finalDriveRes.id),
            resourceType: 'drive',
            secureUrl: null,
            checksum: finalDriveRes.md5Checksum ? String(finalDriveRes.md5Checksum) : null,
          }),
        });
        const completeData = await completeRes.json();
        if (!completeRes.ok || !completeData.ok) {
          throw new Error(completeData.error || 'Failed to save Google Drive file metadata');
        }

        setUploadQueue((q) =>
          q.map((it) => (it.id === itemId ? { ...it, stage: 'COMPLETED', percent: 100 } : it))
        );
        loadFiles();
        loadAccounts();
        return;
      }

      // Fallback for non-Cloudinary providers (Google Drive, Dropbox, OneDrive)
      const fd = new FormData();
      fd.append('file', file);
      if (selectedAccountId) fd.append('storageAccountId', selectedAccountId);
      if (destFolderId) fd.append('folderId', destFolderId);

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/files/upload');
        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable) return;
          const percent = Math.round((ev.loaded / ev.total) * 100);
          const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          const speed = ev.loaded / elapsedSec;
          const etaSec = speed > 0 ? Math.max(0, Math.round((ev.total - ev.loaded) / speed)) : null;
          setUploadQueue((q) =>
            q.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    stage: percent >= 100 ? 'VERIFYING' : 'UPLOADING',
                    percent,
                    elapsedSec,
                    etaSec,
                  }
                : it
            )
          );
        };
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300 && data.ok && data.file) {
              setUploadQueue((q) =>
                q.map((it) => (it.id === itemId ? { ...it, stage: 'COMPLETED', percent: 100 } : it))
              );
              loadFiles();
              loadAccounts();
              resolve();
            } else {
              reject(new Error(data.error || `HTTP ${xhr.status}`));
            }
          } catch {
            reject(new Error('Invalid server response'));
          }
        };
        xhr.onerror = () => reject(new Error('Network error during upload'));
        xhr.send(fd);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadQueue((q) =>
        q.map((it) => (it.id === itemId ? { ...it, stage: 'FAILED', error: msg } : it))
      );
    }
  }

  async function runAdaptivePool(
    entries: { id: string; file: File; targetFolderId?: string | null }[]
  ) {
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const concurrency = isMobile ? 2 : 6;
    let index = 0;

    async function worker() {
      while (index < entries.length) {
        const current = entries[index++];
        await uploadSingleItem(current.id, current.file, current.targetFolderId);
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, entries.length) }, () => worker());
    await Promise.all(workers);
    loadFiles();
    loadAccounts();
  }

  async function handleUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const newItems = Array.from(fileList).map((file) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      fileName: file.name,
      sizeBytes: file.size,
      stage: 'PREPARING' as const,
      percent: 0,
      elapsedSec: 0,
      etaSec: null,
    }));
    setUploadQueue((q) => [...newItems, ...q]);
    setUploading(true);
    try {
      await runAdaptivePool(newItems);
    } finally {
      setUploading(false);
    }
  }

  async function ensureFolderHierarchy(
    dirPaths: string[],
    baseFolderId: string | null
  ): Promise<Map<string, string>> {
    const pathMap = new Map<string, string>();
    const sorted = Array.from(new Set(dirPaths)).sort(
      (a, b) => a.split('/').length - b.split('/').length
    );

    for (const dirPath of sorted) {
      const parts = dirPath.split('/').filter(Boolean);
      let parentId = baseFolderId;
      let accPath = '';
      for (const part of parts) {
        accPath = accPath ? `${accPath}/${part}` : part;
        if (pathMap.has(accPath)) {
          parentId = pathMap.get(accPath)!;
          continue;
        }
        const res = await fetch('/api/files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: part,
            parentId,
            storageAccountId: selectedAccountId || undefined,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `Failed to create folder "${part}"`);
        }
        const data = await res.json();
        pathMap.set(accPath, data.folder.id);
        parentId = data.folder.id;
      }
    }
    return pathMap;
  }

  async function handleFolderUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setStatusMsg('Creating folder structure...');
    try {
      const filesArr = Array.from(fileList);
      const dirPaths: string[] = [];
      for (const f of filesArr) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const parts = rel.split('/').filter((p) => p && p !== '.' && p !== '..');
        if (parts.length > 1) {
          dirPaths.push(parts.slice(0, -1).join('/'));
        }
      }

      const pathMap = await ensureFolderHierarchy(dirPaths, currentFolderId);
      setStatusMsg('');

      const queueEntries = filesArr.map((file) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const parts = rel.split('/').filter((p) => p && p !== '.' && p !== '..');
        const dirKey = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
        const targetFolderId = dirKey ? pathMap.get(dirKey) ?? currentFolderId : currentFolderId;
        return {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          file,
          fileName: rel,
          sizeBytes: file.size,
          stage: 'PREPARING' as const,
          percent: 0,
          elapsedSec: 0,
          etaSec: null,
          targetFolderId,
        };
      });

      setUploadQueue((q) => [...queueEntries, ...q]);
      await runAdaptivePool(queueEntries);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Folder upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleZipExtractUpload(fileList: FileList | null) {
    const zipFile = fileList?.[0];
    if (!zipFile) return;
    setUploading(true);
    setStatusMsg(`Extracting ${zipFile.name}...`);
    try {
      const zip = await JSZip.loadAsync(zipFile);
      const entries = Object.values(zip.files).filter((e) => !e.dir);
      const dirPaths: string[] = [];
      for (const entry of entries) {
        const clean = entry.name.replace(/\\/g, '/');
        if (clean.includes('..')) continue;
        const parts = clean.split('/').filter(Boolean);
        if (parts.length > 1) {
          dirPaths.push(parts.slice(0, -1).join('/'));
        }
      }

      const pathMap = await ensureFolderHierarchy(dirPaths, currentFolderId);
      setStatusMsg('');

      const queueEntries: {
        id: string;
        file: File;
        fileName: string;
        sizeBytes: number;
        stage: 'PREPARING';
        percent: number;
        elapsedSec: number;
        etaSec: null;
        targetFolderId: string | null;
      }[] = [];

      for (const entry of entries) {
        const clean = entry.name.replace(/\\/g, '/');
        if (clean.includes('..')) continue;
        const parts = clean.split('/').filter(Boolean);
        const fileName = parts[parts.length - 1];
        if (!fileName) continue;
        const blob = await entry.async('blob');
        const extractedFile = new window.File([blob], fileName, { type: 'application/octet-stream' });
        const dirKey = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
        const targetFolderId = dirKey ? pathMap.get(dirKey) ?? currentFolderId : currentFolderId;
        queueEntries.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          file: extractedFile,
          fileName: clean,
          sizeBytes: extractedFile.size,
          stage: 'PREPARING',
          percent: 0,
          elapsedSec: 0,
          etaSec: null,
          targetFolderId,
        });
      }

      setUploadQueue((q) => [...queueEntries, ...q]);
      await runAdaptivePool(queueEntries);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'ZIP extraction failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateFolder() {
    const name = prompt('Enter new folder name:');
    if (!name?.trim()) return;
    const res = await fetch('/api/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        parentId: currentFolderId,
        storageAccountId: selectedAccountId || undefined,
      }),
    });
    if (res.ok) loadFiles();
  }

  async function handleFileAction(id: string, action: string, extra?: Record<string, unknown>) {
    const res = await fetch(`/api/files/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...extra }),
    });
    const data = await res.json();
    if (action === 'CREATE_SHARE' && data.shareToken) {
      const url = `${window.location.origin}/api/files/${id}/download?token=${data.shareToken}`;
      navigator.clipboard?.writeText(url);
      setStatusMsg('Share link copied to clipboard!');
      setTimeout(() => setStatusMsg(''), 4000);
    }
    loadFiles();
  }

  async function handlePermanentDelete(id: string) {
    if (!confirm('Permanently delete this file from cloud storage?')) return;
    await fetch(`/api/files/${id}`, { method: 'DELETE' });
    loadFiles();
    loadAccounts();
  }

  async function handleDeleteFolder(id: string, name: string) {
    if (!confirm(`Permanently delete folder "${name}" and all files inside it?`)) return;
    await fetch(`/api/folders/${id}`, { method: 'DELETE' });
    loadFiles();
    loadAccounts();
  }

  async function handleConnectAccount(e: React.FormEvent) {
    e.preventDefault();
    setConnError('');
    const res = await fetch('/api/storage/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: connProvider,
        name: connName,
        cloudName: connCloudName,
        apiKey: connApiKey,
        apiSecret: connApiSecret,
        accessToken: connToken,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setConnError(data.error || 'Failed to connect account');
      return;
    }
    setShowConnect(false);
    setConnName('');
    setConnCloudName('');
    setConnApiKey('');
    setConnApiSecret('');
    setConnToken('');
    loadAccounts();
  }

  async function handleTransferSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!transferFile || !targetAccId) return;
    setStatusMsg(`Transferring ${transferFile.name}...`);
    const res = await fetch('/api/transfers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId: transferFile.id, targetAccountId: targetAccId }),
    });
    const data = await res.json();
    setTransferFile(null);
    if (!res.ok) {
      setStatusMsg(`Transfer failed: ${data.error}`);
    } else {
      setStatusMsg('Cross-provider transfer completed!');
      loadFiles();
    }
    setTimeout(() => setStatusMsg(''), 4000);
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  }

  return (
    <div className="flex h-[100dvh] bg-zinc-950 text-zinc-100 antialiased">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900/40 md:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-zinc-800 px-4">
          <Cloud className="h-5 w-5 text-white" />
          <span className="text-sm font-semibold tracking-tight text-white">NetCraft Cloud</span>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3 text-xs">
          <div className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Quick Access
          </div>
          {[
            { id: 'drives', label: 'My Cloud Drives', icon: HardDrive },
            { id: 'recent', label: 'Recent', icon: Clock },
            { id: 'starred', label: 'Starred', icon: Star },
            { id: 'trash', label: 'Trash', icon: Trash2 },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setSection(item.id as typeof section);
                setActiveDriveId(null);
                setFolderStack([{ id: null, name: 'My Files' }]);
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 font-medium transition ${
                section === item.id && !activeDriveId
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          ))}

          <div className="my-3 border-t border-zinc-800 pt-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Devices &amp; Drives
          </div>
          {accounts.map((acc, idx) => {
            const driveLetter = `${String.fromCharCode(67 + idx)}:`;
            const isSelected = section === 'all' && activeDriveId === acc.id;
            return (
              <button
                key={acc.id}
                onClick={() => {
                  setActiveDriveId(acc.id);
                  setSelectedAccountId(acc.id);
                  setSection('all');
                  setFolderStack([{ id: null, name: `${driveLetter} ${acc.name}` }]);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 font-medium transition ${
                  isSelected
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <HardDrive className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {driveLetter} {acc.name}
                  </span>
                </span>
                <span className="text-[10px] text-zinc-500">{acc.provider === 'GOOGLE_DRIVE' ? 'GD' : acc.provider === 'CLOUDINARY' ? 'CLD' : acc.provider.slice(0, 3)}</span>
              </button>
            );
          })}

          <div className="my-3 border-t border-zinc-800 pt-3 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Management
          </div>

          {[
            { id: 'accounts', label: 'Storage Accounts', icon: HardDrive },
            { id: 'analytics', label: 'Live Analytics', icon: BarChart3 },
            { id: 'transfers', label: 'Transfers', icon: ArrowRightLeft },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setActiveDriveId(null);
                setSection(item.id as typeof section);
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 font-medium transition ${
                section === item.id
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200'
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="border-t border-slate-800 p-3">
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/70 md:hidden"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="flex h-full w-72 flex-col border-r border-zinc-800 bg-zinc-950 p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-zinc-800 pb-3">
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-white" />
                <span className="text-sm font-semibold text-white">NetCraft Cloud</span>
              </div>
              <button
                onClick={() => setMobileNavOpen(false)}
                className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto text-xs">
              {[
                { id: 'drives', label: 'My Cloud Drives', icon: HardDrive },
                { id: 'recent', label: 'Recent', icon: Clock },
                { id: 'starred', label: 'Starred', icon: Star },
                { id: 'trash', label: 'Trash', icon: Trash2 },
                { id: 'accounts', label: 'Storage Accounts', icon: HardDrive },
                { id: 'analytics', label: 'Live Analytics', icon: BarChart3 },
                { id: 'transfers', label: 'Transfers', icon: ArrowRightLeft },
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setSection(item.id as typeof section);
                    setActiveDriveId(null);
                    setMobileNavOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </button>
              ))}
              {accounts.length > 0 && (
                <>
                  <div className="my-2 border-t border-zinc-800 pt-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Drives
                  </div>
                  {accounts.map((acc, idx) => {
                    const driveLetter = `${String.fromCharCode(67 + idx)}:`;
                    return (
                      <button
                        key={acc.id}
                        onClick={() => {
                          setActiveDriveId(acc.id);
                          setSelectedAccountId(acc.id);
                          setSection('all');
                          setFolderStack([{ id: null, name: `${driveLetter} ${acc.name}` }]);
                          setMobileNavOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-zinc-300 hover:bg-zinc-800"
                      >
                        <span className="truncate">
                          {driveLetter} {acc.name}
                        </span>
                        <span className="text-[10px] text-zinc-500">{acc.provider}</span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
            <button
              onClick={handleLogout}
              className="mt-2 flex w-full items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2.5 text-xs text-zinc-300 hover:bg-zinc-900"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col overflow-hidden pb-14 md:pb-0">
        {/* Top Toolbar */}
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/40 px-3 py-2 md:px-5">
          <div className="flex items-center gap-2 text-xs">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md p-2 text-zinc-300 hover:bg-zinc-800 md:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            {section === 'all' && (
              <>
                <button
                  disabled={folderStack.length <= 1}
                  onClick={() => setFolderStack((s) => s.slice(0, -1))}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-800 disabled:opacity-30"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                <div className="flex items-center gap-1">
                  {folderStack.map((f, idx) => (
                    <div key={f.id ?? 'root'} className="flex items-center gap-1">
                      {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-600" />}
                      <button
                        onClick={() => setFolderStack((s) => s.slice(0, idx + 1))}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-200 hover:bg-slate-800"
                      >
                        {f.name}
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
            {section !== 'all' && (
              <span className="text-sm font-semibold capitalize text-white">{section}</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {statusMsg && (
              <span className="rounded-md bg-sky-500/15 px-2.5 py-1 text-xs text-sky-300">
                {statusMsg}
              </span>
            )}

            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search all clouds..."
                className="w-48 rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-sky-500"
              />
            </div>

            {accounts.length > 0 && (
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 outline-none"
                title="Upload Destination"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.provider})
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={handleCreateFolder}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New Folder
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleUpload(e.target.files)}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={(e) => handleFolderUpload(e.target.files)}
            />
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => handleZipExtractUpload(e.target.files)}
            />
            <button
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50"
            >
              <UploadCloud className="h-3.5 w-3.5" />
              <span>{uploading ? 'Uploading...' : 'Upload File'}</span>
            </button>
            <button
              disabled={uploading}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
              title="Upload entire folder with nested structure"
            >
              <FolderUp className="h-3.5 w-3.5" />
              <span>Upload Folder</span>
            </button>
            <button
              disabled={uploading}
              onClick={() => zipInputRef.current?.click()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
              title="Mobile-friendly: Extract .zip and upload folder structure"
            >
              <FileArchive className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">ZIP Extract</span>
            </button>

            <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
              <button
                onClick={() => setViewMode('list')}
                className={`rounded p-1 ${viewMode === 'list' ? 'bg-slate-800 text-white' : 'text-slate-500'}`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setViewMode('grid')}
                className={`rounded p-1 ${viewMode === 'grid' ? 'bg-slate-800 text-white' : 'text-slate-500'}`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main
          className="flex-1 overflow-y-auto p-6"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleUpload(e.dataTransfer.files);
          }}
        >
          {/* Windows "This PC" My Cloud Drives View */}
          {section === 'drives' && (
            <div>
              <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-white">My Cloud Drives</h2>
                  <p className="text-xs text-zinc-400">
                    {accounts.length} connected drive{accounts.length === 1 ? '' : 's'} · Each
                    drive is an independent storage environment
                  </p>
                </div>
                <button
                  onClick={() => {
                    const label = prompt(
                      'Enter a name for this Google Drive connection:',
                      'Google Drive — Personal'
                    );
                    if (label?.trim()) {
                      window.location.href = `/api/oauth/google/start?name=${encodeURIComponent(
                        label.trim()
                      )}`;
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-2 text-xs font-medium text-zinc-950 transition hover:bg-zinc-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Cloud Drive (Google Drive)
                </button>
              </div>

              <div className="mb-3 text-xs font-medium text-zinc-400">
                Devices and Cloud Storage ({accounts.length})
              </div>

              {accounts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-800 p-10 text-center text-xs text-zinc-500">
                  No cloud drives connected yet. Contact your administrator or click &ldquo;Add
                  Cloud Drive&rdquo; to connect Google Drive.
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {accounts.map((acc, idx) => {
                    const driveLetter = `${String.fromCharCode(67 + idx)}:`;
                    const pct =
                      acc.quotaTotalBytes && acc.quotaUsedBytes !== null
                        ? Math.min(
                            100,
                            Math.round((acc.quotaUsedBytes / acc.quotaTotalBytes) * 100)
                          )
                        : null;
                    const barColor =
                      pct === null
                        ? 'bg-zinc-600'
                        : pct >= 95
                          ? 'bg-rose-500'
                          : pct >= 85
                            ? 'bg-amber-500'
                            : pct >= 70
                              ? 'bg-yellow-500'
                              : 'bg-white';

                    return (
                      <div
                        key={acc.id}
                        onClick={() => {
                          setActiveDriveId(acc.id);
                          setSelectedAccountId(acc.id);
                          setSection('all');
                          setFolderStack([{ id: null, name: `${driveLetter} ${acc.name}` }]);
                        }}
                        className="relative cursor-pointer rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 text-left transition hover:border-zinc-600 hover:bg-zinc-900"
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 font-mono text-xs font-bold text-white">
                              {driveLetter}
                            </div>
                            <div>
                              <h3 className="text-sm font-semibold text-white">{acc.name}</h3>
                              <p className="text-[11px] text-zinc-400">
                                {acc.provider} · {acc.accountIdentifier || acc.status}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {acc.isDefault && (
                              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                                Default
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDriveMenuId(driveMenuId === acc.id ? null : acc.id);
                              }}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                              title="Drive options"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {driveMenuId === acc.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-4 top-12 z-30 w-48 rounded-lg border border-zinc-800 bg-zinc-950 py-1 text-xs shadow-xl"
                          >
                            <button
                              onClick={async () => {
                                setDriveMenuId(null);
                                const newName = prompt('Rename drive:', acc.name);
                                if (newName?.trim()) {
                                  await fetch(`/api/storage/accounts/${acc.id}`, {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ name: newName.trim() }),
                                  });
                                  loadAccounts();
                                }
                              }}
                              className="block w-full px-3 py-1.5 text-left text-zinc-300 hover:bg-zinc-800 hover:text-white"
                            >
                              Rename Drive
                            </button>
                            <button
                              onClick={async () => {
                                setDriveMenuId(null);
                                await fetch(`/api/storage/accounts/${acc.id}`, {
                                  method: 'PATCH',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ action: 'SYNC' }),
                                });
                                loadAccounts();
                                loadFiles();
                              }}
                              className="block w-full px-3 py-1.5 text-left text-zinc-300 hover:bg-zinc-800 hover:text-white"
                            >
                              Sync &amp; Refresh Storage
                            </button>
                            {acc.provider === 'GOOGLE_DRIVE' && (
                              <button
                                onClick={() => {
                                  setDriveMenuId(null);
                                  window.location.href = `/api/oauth/google/start?accountId=${encodeURIComponent(acc.id)}&name=${encodeURIComponent(acc.name)}`;
                                }}
                                className="block w-full px-3 py-1.5 text-left text-sky-400 hover:bg-zinc-800"
                              >
                                Re-authorize Google Drive
                              </button>
                            )}
                            {acc.status === 'DISCONNECTED' && acc.provider === 'GOOGLE_DRIVE' ? (
                              <button
                                onClick={() => {
                                  setDriveMenuId(null);
                                  window.location.href = `/api/oauth/google/start?name=${encodeURIComponent(acc.name)}`;
                                }}
                                className="block w-full px-3 py-1.5 text-left text-emerald-400 hover:bg-zinc-800"
                              >
                                Reconnect Google Drive
                              </button>
                            ) : (
                              <button
                                onClick={async () => {
                                  setDriveMenuId(null);
                                  if (
                                    !confirm(
                                      `Disconnect "${acc.name}"? NetCraft Cloud will stop accessing this account until it is reconnected. Your remote files will remain unchanged.`
                                    )
                                  )
                                    return;
                                  await fetch(`/api/storage/accounts/${acc.id}`, {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ action: 'DISCONNECT' }),
                                  });
                                  loadAccounts();
                                }}
                                className="block w-full px-3 py-1.5 text-left text-amber-400 hover:bg-zinc-800"
                              >
                                Disconnect Account
                              </button>
                            )}
                            <button
                              onClick={async () => {
                                setDriveMenuId(null);
                                if (
                                  !confirm(
                                    `Remove "${acc.name}" from NetCraft Cloud?\n\nYour files stored with the cloud provider will remain untouched. This only removes the storage connection from NetCraft Cloud.`
                                  )
                                )
                                  return;
                                await fetch(`/api/storage/accounts/${acc.id}`, {
                                  method: 'DELETE',
                                });
                                loadAccounts();
                              }}
                              className="block w-full px-3 py-1.5 text-left text-rose-400 hover:bg-zinc-800"
                            >
                              Remove Drive
                            </button>
                          </div>
                        )}

                        <div className="mt-4">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{ width: `${pct ?? 0}%` }}
                            />
                          </div>
                          <div className="mt-2 flex justify-between text-[11px] text-zinc-400">
                            <span>
                              {acc.quotaAvailableBytes !== null
                                ? `${formatBytes(acc.quotaAvailableBytes)} free of ${formatBytes(
                                    acc.quotaTotalBytes
                                  )}`
                                : acc.quotaUsedBytes !== null
                                  ? `Used: ${formatBytes(acc.quotaUsedBytes)}`
                                  : 'Storage capacity unavailable'}
                            </span>
                            {pct !== null && <span className="font-mono">{pct}%</span>}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Storage Accounts View */}
          {section === 'accounts' && (
            <div>
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-white">Assigned Storage Accounts</h2>
                  <p className="text-xs text-zinc-400">
                    Cloud storage accounts provisioned by your administrator or connected via OAuth.
                  </p>
                </div>
                <button
                  onClick={() => {
                    const label = prompt('Enter a name for this Google Drive connection:', 'Google Drive — Personal');
                    if (label?.trim()) {
                      window.location.href = `/api/oauth/google/start?name=${encodeURIComponent(label.trim())}`;
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-2 text-xs font-medium text-zinc-950 transition hover:bg-zinc-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Connect Google Drive
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {accounts.map((acc) => {
                  const pct =
                    acc.quotaTotalBytes && acc.quotaUsedBytes !== null
                      ? Math.min(100, Math.round((acc.quotaUsedBytes / acc.quotaTotalBytes) * 100))
                      : null;
                  return (
                    <div
                      key={acc.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-sky-400">
                            {acc.provider}
                          </span>
                          <h3 className="mt-2 text-sm font-semibold text-white">{acc.name}</h3>
                          <p className="text-xs text-slate-400">
                            {acc.accountIdentifier || 'Connected'}
                          </p>
                        </div>
                        {acc.isDefault && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" /> Default
                          </span>
                        )}
                      </div>

                      <div className="mt-4">
                        <div className="flex justify-between text-xs text-slate-400">
                          <span>Used: {formatBytes(acc.quotaUsedBytes)}</span>
                          <span>Total: {formatBytes(acc.quotaTotalBytes)}</span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full bg-sky-500"
                            style={{ width: `${pct ?? 0}%` }}
                          />
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3 text-xs">
                        <button
                          onClick={async () => {
                            await fetch(`/api/storage/accounts/${acc.id}`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'SYNC' }),
                            });
                            loadAccounts();
                          }}
                          className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                        >
                          <RefreshCw className="h-3 w-3" /> Sync
                        </button>
                        {!acc.isDefault && (
                          <button
                            onClick={async () => {
                              await fetch(`/api/storage/accounts/${acc.id}`, {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ isDefault: true }),
                              });
                              loadAccounts();
                            }}
                            className="text-sky-400 hover:underline"
                          >
                            Set Default
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live Analytics View */}
          {section === 'analytics' && analytics && (
            <div className="space-y-6">
              <h2 className="text-lg font-semibold text-white">Live Storage Analytics</h2>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Total Used Storage</div>
                  <div className="mt-1 text-2xl font-bold text-white">
                    {formatBytes(analytics.totalUsedBytes)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Total Available Storage</div>
                  <div className="mt-1 text-2xl font-bold text-emerald-400">
                    {formatBytes(analytics.totalAvailableBytes)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Application User Quota</div>
                  <div className="mt-1 text-2xl font-bold text-sky-400">
                    {formatBytes(analytics.userQuotaBytes)}
                  </div>
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <h3 className="mb-3 text-sm font-semibold text-white">By File Type</h3>
                  <div className="space-y-2.5 text-xs">
                    {Object.entries(analytics.byType).map(([cat, info]) => (
                      <div key={cat} className="flex items-center justify-between">
                        <span className="text-slate-300">
                          {cat} ({info.count})
                        </span>
                        <span className="font-mono text-slate-400">{formatBytes(info.bytes)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <h3 className="mb-3 text-sm font-semibold text-white">Largest Files</h3>
                  <div className="space-y-2.5 text-xs">
                    {analytics.largestFiles.map((f) => (
                      <div key={f.id} className="flex items-center justify-between">
                        <span className="truncate text-slate-300">{f.name}</span>
                        <span className="font-mono text-slate-400">{formatBytes(f.sizeBytes)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Transfers View */}
          {section === 'transfers' && (
            <div>
              <h2 className="mb-4 text-lg font-semibold text-white">Cross-Provider Transfers</h2>
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                    <tr>
                      <th className="px-4 py-3">File</th>
                      <th className="px-4 py-3">Size</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {transfers.map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-3 font-medium text-white">{t.fileName}</td>
                        <td className="px-4 py-3 text-slate-400">{formatBytes(t.totalBytes)}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] ${
                              t.status === 'COMPLETED'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : t.status === 'FAILED'
                                  ? 'bg-rose-500/15 text-rose-400'
                                  : 'bg-sky-500/15 text-sky-400'
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-400">
                          {new Date(t.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* File Explorer List / Grid */}
          {['all', 'recent', 'starred', 'trash'].includes(section) && (
            <>
              {uploadQueue.length > 0 && (
                <div className="mb-4 space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5 text-xs">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="font-medium text-zinc-200">
                      Upload Queue ({uploadQueue.length})
                    </span>
                    <button
                      onClick={() =>
                        setUploadQueue((q) => q.filter((it) => it.stage !== 'COMPLETED'))
                      }
                      className="text-[11px] text-zinc-400 hover:text-white"
                    >
                      Clear Completed
                    </button>
                  </div>
                  {uploadQueue.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-zinc-800/80 bg-zinc-950/70 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-zinc-200">{item.fileName}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          {item.stage === 'COMPLETED' && (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                              Upload complete
                            </span>
                          )}
                          {item.stage === 'VERIFYING' && (
                            <span className="text-amber-300">
                              Upload transferred — verifying storage...
                            </span>
                          )}
                          {item.stage === 'UPLOADING' && (
                            <span className="font-mono text-zinc-300">
                              {item.percent}% · {item.elapsedSec}s
                              {item.etaSec !== null ? ` · ~${item.etaSec}s left` : ''}
                            </span>
                          )}
                          {item.stage === 'FAILED' && (
                            <button
                              onClick={() => uploadSingleItem(item.id, item.file)}
                              className="rounded bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-950 hover:bg-zinc-200"
                            >
                              Retry
                            </button>
                          )}
                          <button
                            onClick={() =>
                              setUploadQueue((q) => q.filter((it) => it.id !== item.id))
                            }
                            className="text-zinc-500 hover:text-white"
                            title="Dismiss"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {item.error && (
                        <p className="mt-1 text-[11px] text-rose-400">{item.error}</p>
                      )}
                      {(item.stage === 'UPLOADING' || item.stage === 'VERIFYING') && (
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-white transition-all duration-200"
                            style={{ width: `${item.percent}%` }}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                <div>
                  <span>
                    {folders.length} folders, {files.length} files (drag &amp; drop files anywhere to
                    upload)
                  </span>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    Supported: Firmware (.bin, .img, .iso), Android (.apk), Archives (.zip, .rar, .7z),
                    Scripts/Code (.sh, .py, .ts, .js, .json), Documents (.pdf, .docx, .xlsx), Media
                    (.png, .jpg, .mp4, .mp3, .wav)
                  </p>
                </div>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-300"
                >
                  <option value="name">Sort: Name</option>
                  <option value="size">Sort: Size</option>
                  <option value="date">Sort: Date</option>
                  <option value="type">Sort: Type</option>
                </select>
              </div>

              {folders.length === 0 && files.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 py-20 text-center">
                  <UploadCloud className="h-10 w-10 text-slate-600" />
                  <p className="mt-3 text-sm font-medium text-slate-300">This folder is empty</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Drag and drop files here or click Upload to store files in your connected cloud.
                  </p>
                </div>
              ) : viewMode === 'grid' ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {folders.map((folder) => (
                    <button
                      key={folder.id}
                      onClick={() =>
                        setFolderStack((s) => [...s, { id: folder.id, name: folder.name }])
                      }
                      className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center hover:border-sky-500/50 hover:bg-slate-900"
                    >
                      <Folder className="h-10 w-10 text-amber-400" />
                      <span className="mt-2 w-full truncate text-xs font-medium text-slate-200">
                        {folder.name}
                      </span>
                    </button>
                  ))}
                  {files.map((file) => (
                    <div
                      key={file.id}
                      className="group relative flex flex-col items-center rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center hover:border-slate-700"
                    >
                      {getFileIcon(file.mimeType, file.extension)}
                      <span className="mt-2 w-full truncate text-xs font-medium text-slate-200">
                        {file.name}
                      </span>
                      <span className="mt-0.5 text-[10px] text-slate-500">
                        {formatBytes(file.sizeBytes)} · {file.storageAccount.provider}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Name</th>
                        <th className="px-4 py-2.5 font-medium">Cloud Provider</th>
                        <th className="px-4 py-2.5 font-medium">Size</th>
                        <th className="px-4 py-2.5 font-medium">Modified</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {folders.map((folder) => (
                        <tr
                          key={folder.id}
                          onClick={() =>
                            setFolderStack((s) => [...s, { id: folder.id, name: folder.name }])
                          }
                          className="cursor-pointer hover:bg-zinc-800/40"
                        >
                          <td className="flex items-center gap-2.5 px-4 py-2.5 font-medium text-white">
                            <Folder className="h-4 w-4 text-amber-400" />
                            {folder.name}
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">
                            {folder.storageAccount.name}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500">—</td>
                          <td className="px-4 py-2.5 text-slate-500">—</td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="flex justify-end gap-1">
                              <a
                                href={`/api/folders/${folder.id}/download`}
                                title="Download folder as .zip"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-white"
                              >
                                <Download className="h-3.5 w-3.5" />
                                .zip
                              </a>
                              <button
                                title="Delete Folder"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteFolder(folder.id, folder.name);
                                }}
                                className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {files.map((file) => (
                        <tr key={file.id} className="hover:bg-slate-800/40">
                          <td className="flex items-center gap-2.5 px-4 py-2.5 font-medium text-slate-200">
                            {getFileIcon(file.mimeType, file.extension)}
                            <span className="truncate">{file.name}</span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">
                            {file.storageAccount.name} ({file.storageAccount.provider})
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-400">
                            {formatBytes(file.sizeBytes)}
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">
                            {new Date(file.updatedAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex justify-end gap-1">
                              {!file.isTrashed ? (
                                <>
                                  <a
                                    href={`/api/files/${file.id}/download`}
                                    title="Download"
                                    className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-sky-400"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </a>
                                  <button
                                    title="Star"
                                    onClick={() =>
                                      handleFileAction(file.id, 'STAR', {
                                        isStarred: !file.isStarred,
                                      })
                                    }
                                    className={`rounded p-1.5 hover:bg-slate-800 ${
                                      file.isStarred ? 'text-amber-400' : 'text-slate-400'
                                    }`}
                                  >
                                    <Star className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    title="Copy Share Link"
                                    onClick={() => handleFileAction(file.id, 'CREATE_SHARE')}
                                    className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
                                  >
                                    <Share2 className="h-3.5 w-3.5" />
                                  </button>
                                  {accounts.length > 1 && (
                                    <button
                                      title="Transfer to another cloud"
                                      onClick={() => {
                                        setTransferFile(file);
                                        const other = accounts.find(
                                          (a) => a.id !== file.storageAccount.id
                                        );
                                        if (other) setTargetAccId(other.id);
                                      }}
                                      className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-400"
                                    >
                                      <ArrowRightLeft className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    title="Move to Trash"
                                    onClick={() => handleFileAction(file.id, 'TRASH')}
                                    className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    title="Restore"
                                    onClick={() => handleFileAction(file.id, 'RESTORE')}
                                    className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-400"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    title="Delete Permanently"
                                    onClick={() => handlePermanentDelete(file.id)}
                                    className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Connect Storage Account Modal */}
      {showConnect && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Connect Storage Account</h3>
              <button onClick={() => setShowConnect(false)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            {connError && (
              <div className="mb-3 rounded-lg bg-rose-500/10 p-2.5 text-xs text-rose-300">
                {connError}
              </div>
            )}
            <form onSubmit={handleConnectAccount} className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-400">Provider</label>
                <select
                  value={connProvider}
                  onChange={(e) => setConnProvider(e.target.value as typeof connProvider)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                >
                  <option value="CLOUDINARY">Cloudinary</option>
                  <option value="GOOGLE_DRIVE">Google Drive (OAuth Token)</option>
                  <option value="DROPBOX">Dropbox (OAuth Token)</option>
                  <option value="ONEDRIVE">Microsoft OneDrive (OAuth Token)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Account Label</label>
                <input
                  required
                  value={connName}
                  onChange={(e) => setConnName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  placeholder="e.g. Firmware Cloudinary"
                />
              </div>
              {connProvider === 'CLOUDINARY' ? (
                <>
                  <input
                    required
                    value={connCloudName}
                    onChange={(e) => setConnCloudName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    placeholder="Cloud Name"
                  />
                  <input
                    required
                    value={connApiKey}
                    onChange={(e) => setConnApiKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    placeholder="API Key"
                  />
                  <input
                    required
                    type="password"
                    value={connApiSecret}
                    onChange={(e) => setConnApiSecret(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    placeholder="API Secret"
                  />
                </>
              ) : (
                <input
                  required
                  type="password"
                  value={connToken}
                  onChange={(e) => setConnToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  placeholder="OAuth Access Token"
                />
              )}
              <button
                type="submit"
                className="w-full rounded-lg bg-sky-500 py-2 font-semibold text-slate-950 hover:bg-sky-400"
              >
                Test &amp; Connect
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Cross-Provider Transfer Modal */}
      {transferFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-sm font-semibold text-white">
              Transfer &ldquo;{transferFile.name}&rdquo;
            </h3>
            <form onSubmit={handleTransferSubmit} className="mt-4 space-y-3 text-xs">
              <select
                value={targetAccId}
                onChange={(e) => setTargetAccId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              >
                {accounts
                  .filter((a) => a.id !== transferFile.storageAccount.id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.provider})
                    </option>
                  ))}
              </select>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransferFile(null)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950"
                >
                  Start Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Mobile Bottom Navigation Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-zinc-800 bg-zinc-950/95 py-1.5 backdrop-blur md:hidden">
        {[
          { id: 'drives', label: 'Drives', icon: HardDrive },
          { id: 'recent', label: 'Recent', icon: Clock },
          { id: 'starred', label: 'Starred', icon: Star },
          { id: 'transfers', label: 'Transfers', icon: ArrowRightLeft },
          { id: 'accounts', label: 'Accounts', icon: Cloud },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => {
              setActiveDriveId(null);
              setSection(item.id as typeof section);
            }}
            className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] ${
              section === item.id ? 'text-white' : 'text-zinc-500'
            }`}
          >
            <item.icon className="h-4 w-4" />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
