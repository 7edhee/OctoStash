import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FileLock2,
  FileText,
  FolderPlus,
  KeyRound,
  Lock,
  LockOpen,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {ConnectPanel, type EnvVaultStatus} from './components/ConnectPanel';
import {FilePreviewModal} from './components/FilePreviewModal';
import {decryptVaultBytes, encryptFileForVault, formatBytes} from './lib/cryptoVault';
import type {CommitItem, GitHubRepo, GitHubUser, UploadTask, VaultFile} from './types/vault';

type ActiveSection = 'vault' | 'commits' | 'security';
type FileFilter = 'all' | 'pdf' | 'encrypted' | 'other';

export default function App() {
  // Session state kept strictly in React memory (never localStorage/sessionStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [lockedRepo, setLockedRepo] = useState<GitHubRepo | null>(null);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [envVault, setEnvVault] = useState<EnvVaultStatus>({
    configured: false,
    repoFullName: null,
    requiresClaim: false,
  });
  const [isConnecting, setIsConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Workspace navigation
  const [activeSection, setActiveSection] = useState<ActiveSection>('vault');

  // Repositories & target folder
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoKey, setSelectedRepoKey] = useState<string>('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [targetFolder, setTargetFolder] = useState('vault');

  // Create private repository inline form
  const [showNewRepoForm, setShowNewRepoForm] = useState(false);
  const [newRepoName, setNewRepoName] = useState('gitvault-storage');
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [creatingRepo, setCreatingRepo] = useState(false);

  // Files & commits
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [commits, setCommits] = useState<CommitItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);

  // Search & filter
  const [searchQuery, setSearchQuery] = useState('');
  const [fileFilter, setFileFilter] = useState<FileFilter>('all');

  // Client-side AES-256-GCM encryption
  const [encryptionEnabled, setEncryptionEnabled] = useState(false);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [copiedPassphrase, setCopiedPassphrase] = useState(false);

  // Drag & drop + automatic upload queue
  const [isDragging, setIsDragging] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const connectSectionRef = useRef<HTMLDivElement | null>(null);

  // Preview & inline delete confirmation
  const [previewFile, setPreviewFile] = useState<VaultFile | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

  const selectedRepo = useMemo(
    () => lockedRepo ?? repos.find((r) => r.fullName === selectedRepoKey) ?? null,
    [lockedRepo, repos, selectedRepoKey],
  );

  // Fetch OAuth & dedicated repo status on mount
  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/github/status');
      const data = (await res.json()) as {
        oauthConfigured?: boolean;
        callbackUrl?: string;
        envVault?: EnvVaultStatus;
      };
      setOauthConfigured(Boolean(data.oauthConfigured));
      setCallbackUrl(data.callbackUrl || `${window.location.origin}/auth/callback`);
      if (data.envVault) {
        setEnvVault(data.envVault);
      }
    } catch {
      setCallbackUrl(`${window.location.origin}/auth/callback`);
    }
  }, []);

  useEffect(() => {
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  // Listen for OAuth popup postMessage
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setIsConnecting(false);
        setAuthError(String(event.data.error || 'GitHub authorization was cancelled.'));
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS' && typeof event.data.exchangeCode === 'string') {
        try {
          const res = await fetch('/api/auth/exchange', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({exchangeCode: event.data.exchangeCode}),
          });
          const data = (await res.json()) as {
            sessionToken?: string;
            user?: GitHubUser;
            lockedRepo?: GitHubRepo | null;
            error?: string;
          };
          if (!res.ok || !data.sessionToken || !data.user) {
            throw new Error(data.error || 'Failed to finalize GitHub login.');
          }
          setSessionToken(data.sessionToken);
          setUser(data.user);
          setLockedRepo(data.lockedRepo ?? null);
          setAuthError(null);
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'GitHub login failed.');
        } finally {
          setIsConnecting(false);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const loadRepos = useCallback(async (token: string) => {
    setLoadingRepos(true);
    try {
      const res = await fetch('/api/repos', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const data = (await res.json()) as {repos?: GitHubRepo[]; error?: string};
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load repositories.');
      }
      const list = data.repos || [];
      setRepos(list);
      setSelectedRepoKey((prev) => {
        if (prev && list.some((r) => r.fullName === prev)) return prev;
        const vaultMatch = list.find((r) => r.name.toLowerCase().includes('vault'));
        return vaultMatch?.fullName || list[0]?.fullName || '';
      });
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Could not fetch repositories.');
    } finally {
      setLoadingRepos(false);
    }
  }, []);

  const loadFiles = useCallback(async () => {
    if (!sessionToken || !selectedRepo) return;
    setLoadingFiles(true);
    setFilesError(null);
    try {
      const params = new URLSearchParams({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        branch: selectedRepo.defaultBranch,
      });
      const res = await fetch(`/api/files?${params.toString()}`, {
        headers: {Authorization: `Bearer ${sessionToken}`},
      });
      const data = (await res.json()) as {
        files?: VaultFile[];
        commits?: CommitItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load repository files.');
      }
      setFiles(data.files || []);
      setCommits(data.commits || []);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Failed to load repository files.');
    } finally {
      setLoadingFiles(false);
    }
  }, [sessionToken, selectedRepo]);

  useEffect(() => {
    if (sessionToken) {
      if (lockedRepo) {
        setRepos([lockedRepo]);
        setSelectedRepoKey(lockedRepo.fullName);
      } else {
        void loadRepos(sessionToken);
      }
    } else {
      setRepos([]);
      setSelectedRepoKey('');
      setFiles([]);
      setCommits([]);
    }
  }, [sessionToken, lockedRepo, loadRepos]);

  useEffect(() => {
    if (sessionToken && selectedRepo) {
      void loadFiles();
    } else {
      setFiles([]);
      setCommits([]);
    }
  }, [sessionToken, selectedRepo, loadFiles]);

  const handleConnectOAuth = async () => {
    setIsConnecting(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/github/url');
      const data = (await res.json()) as {url?: string; error?: string};
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Unable to start GitHub OAuth.');
      }
      const popup = window.open(data.url, 'oauth_popup', 'width=620,height=720');
      if (!popup) {
        throw new Error('Popup was blocked by your browser. Please allow popups and try again.');
      }
    } catch (err) {
      setIsConnecting(false);
      setAuthError(err instanceof Error ? err.message : 'Failed to open GitHub login.');
    }
  };

  const handleConnectPat = async (token: string, repoInput?: string) => {
    setIsConnecting(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/pat', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({token, repo: repoInput}),
      });
      const data = (await res.json()) as {
        sessionToken?: string;
        user?: GitHubUser;
        lockedRepo?: GitHubRepo | null;
        error?: string;
      };
      if (!res.ok || !data.sessionToken || !data.user) {
        throw new Error(data.error || 'Invalid GitHub token.');
      }
      setSessionToken(data.sessionToken);
      setUser(data.user);
      setLockedRepo(data.lockedRepo ?? null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not authenticate token.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleUnlockEnvVault = async (passcode: string, isClaim: boolean) => {
    setIsConnecting(true);
    setAuthError(null);
    try {
      const endpoint = isClaim ? '/api/auth/claim-passcode' : '/api/auth/unlock';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({passcode}),
      });
      const data = (await res.json()) as {
        sessionToken?: string;
        user?: GitHubUser;
        lockedRepo?: GitHubRepo | null;
        error?: string;
      };
      if (!res.ok || !data.sessionToken || !data.user) {
        throw new Error(data.error || 'Could not unlock repository vault.');
      }
      setSessionToken(data.sessionToken);
      setUser(data.user);
      setLockedRepo(data.lockedRepo ?? null);
      void fetchAuthStatus();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to unlock vault.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (sessionToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {Authorization: `Bearer ${sessionToken}`},
      }).catch(() => undefined);
    }
    setSessionToken(null);
    setUser(null);
    setLockedRepo(null);
    setVaultPassphrase('');
    setUploadTasks([]);
    setActiveSection('vault');
    void fetchAuthStatus();
  };

  const handleCreateRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !newRepoName.trim()) return;
    setCreatingRepo(true);
    setFilesError(null);
    try {
      const res = await fetch('/api/repos/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          name: newRepoName.trim(),
          private: newRepoPrivate,
        }),
      });
      const data = (await res.json()) as {repo?: GitHubRepo; error?: string};
      if (!res.ok || !data.repo) {
        throw new Error(data.error || 'Could not create repository.');
      }
      setRepos((prev) => [data.repo!, ...prev]);
      setSelectedRepoKey(data.repo.fullName);
      setShowNewRepoForm(false);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Repository creation failed.');
    } finally {
      setCreatingRepo(false);
    }
  };

  const generateStrongPassphrase = () => {
    const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%';
    const randomValues = window.crypto.getRandomValues(new Uint32Array(22));
    let out = '';
    for (let i = 0; i < randomValues.length; i++) {
      out += alphabet[randomValues[i] % alphabet.length];
    }
    setVaultPassphrase(out);
    setEncryptionEnabled(true);
    setUploadNotice(null);
  };

  const handleCopyPassphrase = async () => {
    if (!vaultPassphrase) return;
    await navigator.clipboard.writeText(vaultPassphrase).catch(() => undefined);
    setCopiedPassphrase(true);
    setTimeout(() => setCopiedPassphrase(false), 1800);
  };

  const processUploadFiles = async (fileList: FileList | File[]) => {
    if (!sessionToken || !selectedRepo) return;
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    setUploadNotice(null);

    if (encryptionEnabled && vaultPassphrase.length < 4) {
      setUploadNotice('Enter a vault passphrase (at least 4 characters) before uploading encrypted files.');
      return;
    }

    for (const file of incoming) {
      if (file.size === 0) {
        setUploadNotice(`Skipped empty file "${file.name}".`);
        continue;
      }
      if (file.size > 24 * 1024 * 1024) {
        setUploadNotice(`"${file.name}" exceeds the 24 MB upload limit for automatic GitHub commits.`);
        continue;
      }

      const taskId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const initialStatus = encryptionEnabled ? 'encrypting' : 'uploading';

      setUploadTasks((prev) => [
        {
          id: taskId,
          fileName: file.name,
          size: file.size,
          encrypted: encryptionEnabled,
          status: initialStatus,
        },
        ...prev,
      ]);

      try {
        let uploadBlob: Blob = file;
        let uploadFileName = file.name;

        if (encryptionEnabled) {
          uploadBlob = await encryptFileForVault(file, vaultPassphrase);
          uploadFileName = `${file.name}.gitvault`;
          setUploadTasks((prev) =>
            prev.map((t) => (t.id === taskId ? {...t, status: 'uploading'} : t)),
          );
        }

        const formData = new FormData();
        formData.append('owner', selectedRepo.owner);
        formData.append('repo', selectedRepo.name);
        formData.append('branch', selectedRepo.defaultBranch);
        formData.append('folder', targetFolder.trim() || 'vault');
        formData.append('file', uploadBlob, uploadFileName);

        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sessionToken}`,
          },
          body: formData,
        });

        const data = (await res.json()) as {
          path?: string;
          commitSha?: string;
          commitUrl?: string;
          error?: string;
        };

        if (!res.ok || !data.path) {
          throw new Error(data.error || 'GitHub upload failed.');
        }

        setUploadTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: 'synced',
                  targetPath: data.path,
                  commitSha: data.commitSha,
                  commitUrl: data.commitUrl,
                }
              : t,
          ),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Upload failed.';
        setUploadTasks((prev) =>
          prev.map((t) => (t.id === taskId ? {...t, status: 'error', error: message} : t)),
        );
      }
    }

    await loadFiles();
  };

  const handleDownloadFile = async (file: VaultFile) => {
    if (!sessionToken || !selectedRepo) return;

    if (file.isEncrypted && !vaultPassphrase) {
      // Open preview modal which prompts cleanly for the passphrase
      setPreviewFile(file);
      return;
    }

    setDownloadingPath(file.path);
    setFilesError(null);
    try {
      const params = new URLSearchParams({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        branch: selectedRepo.defaultBranch,
        path: file.path,
      });
      const res = await fetch(`/api/files/raw?${params.toString()}`, {
        headers: {Authorization: `Bearer ${sessionToken}`},
      });
      if (!res.ok) {
        throw new Error('Could not download file from GitHub.');
      }
      const buffer = await res.arrayBuffer();

      let blob: Blob;
      if (file.isEncrypted) {
        const decrypted = await decryptVaultBytes(buffer, vaultPassphrase);
        const copy = new Uint8Array(decrypted.bytes.byteLength);
        copy.set(decrypted.bytes);
        blob = new Blob([copy.buffer], {
          type: decrypted.meta.mimeType || 'application/octet-stream',
        });
      } else {
        blob = new Blob([buffer], {type: 'application/octet-stream'});
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.displayName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingPath(null);
    }
  };

  const handleDeleteFile = async (file: VaultFile) => {
    if (!sessionToken || !selectedRepo) return;
    setDeletingPath(file.path);
    setFilesError(null);
    try {
      const res = await fetch('/api/files', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          owner: selectedRepo.owner,
          repo: selectedRepo.name,
          branch: selectedRepo.defaultBranch,
          path: file.path,
          sha: file.sha,
        }),
      });
      const data = (await res.json()) as {error?: string};
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete file from GitHub.');
      }
      setConfirmDeletePath(null);
      await loadFiles();
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeletingPath(null);
    }
  };

  const filteredFiles = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return files.filter((file) => {
      if (fileFilter === 'pdf' && !file.isPdf) return false;
      if (fileFilter === 'encrypted' && !file.isEncrypted) return false;
      if (fileFilter === 'other' && (file.isPdf || file.isEncrypted)) return false;
      if (!query) return true;
      return (
        file.displayName.toLowerCase().includes(query) ||
        file.path.toLowerCase().includes(query)
      );
    });
  }, [files, fileFilter, searchQuery]);

  const counts = useMemo(() => {
    let pdf = 0;
    let encrypted = 0;
    let totalBytes = 0;
    for (const f of files) {
      if (f.isPdf) pdf++;
      if (f.isEncrypted) encrypted++;
      totalBytes += f.size;
    }
    return {total: files.length, pdf, encrypted, totalBytes};
  }, [files]);

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-950">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-zinc-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('vault');
            }}
            className="text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0"
          >
            GitVault
          </a>

          {user ? (
            <nav
              aria-label="Primary"
              className="hidden sm:flex items-center gap-6 text-sm font-medium"
            >
              <button
                type="button"
                onClick={() => setActiveSection('vault')}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  activeSection === 'vault'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                Vault Files
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('commits')}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  activeSection === 'commits'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                Commit Log
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('security')}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  activeSection === 'security'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                Encryption
              </button>
            </nav>
          ) : (
            <nav
              aria-label="Primary"
              className="hidden sm:flex items-center gap-6 text-sm font-medium text-zinc-600"
            >
              <a
                href="#workflow"
                className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0"
              >
                Workflow
              </a>
              <a
                href="#encryption"
                className="hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0"
              >
                Encryption
              </a>
            </nav>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                disabled={!selectedRepo}
                onClick={() => fileInputRef.current?.click()}
                className="h-10 px-4 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Upload Files
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  connectSectionRef.current?.scrollIntoView({behavior: 'smooth'});
                  const input = document.getElementById(
                    envVault.configured ? 'vault-passcode' : 'github-repo',
                  );
                  input?.focus();
                }}
                className="h-10 px-4 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {envVault.configured ? 'Unlock Vault' : 'Connect Repo'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 sm:py-10">
        {!user || !sessionToken ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start pt-2">
            <div className="lg:col-span-7 space-y-8">
              <div className="space-y-4">
                <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-zinc-950 leading-[1.1] text-balance max-w-2xl">
                  Minimal encrypted file &amp; PDF storage backed by GitHub.
                </h1>
                <p className="text-base text-zinc-600 leading-relaxed max-w-xl">
                  Drop PDFs and documents to commit them automatically into a private GitHub repository. Enable optional browser-side AES-256-GCM encryption so only you can unlock stored files.
                </p>
              </div>

              <div id="workflow" className="divide-y divide-zinc-200 border-y border-zinc-200">
                <div className="py-5">
                  <h2 className="text-sm font-semibold text-zinc-950">
                    01. Automatic GitHub Storage Sync
                  </h2>
                  <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                    Uploads immediately buffer, checksum, and commit to your selected private repository branch via the GitHub Contents API without leaving stray copies on disk.
                  </p>
                </div>
                <div id="encryption" className="py-5">
                  <h2 className="text-sm font-semibold text-zinc-950">
                    02. Zero-Knowledge AES-256-GCM Encryption
                  </h2>
                  <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                    Turn on client-side encryption with a vault passphrase. Files are encrypted locally using Web Crypto PBKDF2-SHA256 before upload and stored as self-contained <span className="font-mono text-xs text-zinc-800">.gitvault</span> archives.
                  </p>
                </div>
                <div className="py-5">
                  <h2 className="text-sm font-semibold text-zinc-950">
                    03. Inline PDF Preview &amp; Session Safety
                  </h2>
                  <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                    Preview PDFs, images, and text documents directly inside the vault. GitHub tokens remain in server memory and session identifiers are never written to browser storage.
                  </p>
                </div>
              </div>
            </div>

            <div ref={connectSectionRef} className="lg:col-span-5">
              <ConnectPanel
                oauthConfigured={oauthConfigured}
                callbackUrl={callbackUrl}
                envVault={envVault}
                isConnecting={isConnecting}
                error={authError}
                onConnectOAuth={handleConnectOAuth}
                onConnectPat={handleConnectPat}
                onUnlockEnvVault={handleUnlockEnvVault}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Mobile section switch */}
            <div className="flex sm:hidden items-center gap-1 p-1 bg-zinc-200/70 rounded-lg">
              {(['vault', 'commits', 'security'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveSection(tab)}
                  className={`flex-1 py-2 px-3 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                    activeSection === tab
                      ? 'bg-white text-zinc-950 shadow-sm'
                      : 'text-zinc-600'
                  }`}
                >
                  {tab === 'vault' ? 'Files' : tab === 'commits' ? 'Commits' : 'Encryption'}
                </button>
              ))}
            </div>

            {/* Active Workspace Bar */}
            <section
              aria-label="Storage repository and encryption settings"
              className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={user.avatarUrl}
                      alt={user.login}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-full border border-zinc-200 shrink-0"
                    />
                    <span className="text-sm font-semibold text-zinc-950 whitespace-nowrap">
                      @{user.login}
                    </span>
                  </div>

                  <span className="text-zinc-300 hidden sm:inline" aria-hidden="true">
                    /
                  </span>

                  {lockedRepo ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-600 min-w-0">
                      <a
                        href={lockedRepo.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono font-semibold text-zinc-950 hover:underline underline-offset-2 truncate"
                      >
                        {lockedRepo.name}
                      </a>
                      <span aria-hidden="true">·</span>
                      <span className="whitespace-nowrap">
                        {lockedRepo.private ? 'Private' : 'Public'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono whitespace-nowrap">{lockedRepo.defaultBranch}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 flex-wrap">
                      <label htmlFor="repo-select" className="sr-only">
                        Target GitHub repository
                      </label>
                      <select
                        id="repo-select"
                        value={selectedRepoKey}
                        onChange={(e) => setSelectedRepoKey(e.target.value)}
                        disabled={loadingRepos}
                        className="h-9 pl-3 pr-8 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-950 focus:outline-none focus:border-zinc-900 max-w-[260px]"
                      >
                        {repos.length === 0 ? (
                          <option value="">
                            {loadingRepos ? 'Loading repositories...' : 'No writable repositories found'}
                          </option>
                        ) : (
                          repos.map((r) => (
                            <option key={r.id} value={r.fullName}>
                              {r.name} ({r.private ? 'Private' : 'Public'})
                            </option>
                          ))
                        )}
                      </select>

                      <button
                        type="button"
                        onClick={() => setShowNewRepoForm((prev) => !prev)}
                        className="h-9 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        New Private Repo
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 justify-between lg:justify-end">
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <label htmlFor="folder-input" className="whitespace-nowrap">
                      Folder
                    </label>
                    <input
                      id="folder-input"
                      type="text"
                      value={targetFolder}
                      onChange={(e) => setTargetFolder(e.target.value)}
                      placeholder="vault"
                      className="h-9 w-28 px-2.5 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-xs text-zinc-900 focus:outline-none focus:bg-white focus:border-zinc-900"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setEncryptionEnabled((prev) => !prev);
                      setUploadNotice(null);
                    }}
                    className={`h-9 px-3 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                      encryptionEnabled
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                    }`}
                  >
                    {encryptionEnabled ? (
                      <Lock className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <LockOpen className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                    )}
                    {encryptionEnabled ? 'AES-256-GCM: On' : 'AES-256-GCM: Off'}
                  </button>

                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="h-9 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              </div>

              {/* Inline New Private Repo Form */}
              {showNewRepoForm && (
                <form
                  onSubmit={handleCreateRepo}
                  className="pt-4 border-t border-zinc-200 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
                >
                  <div className="flex-1">
                    <label htmlFor="new-repo-name" className="block text-xs font-medium text-zinc-700 mb-1">
                      New Repository Name
                    </label>
                    <input
                      id="new-repo-name"
                      type="text"
                      value={newRepoName}
                      onChange={(e) => setNewRepoName(e.target.value)}
                      placeholder="gitvault-storage"
                      required
                      className="w-full h-9 px-3 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-xs text-zinc-950 focus:outline-none focus:bg-white focus:border-zinc-900"
                    />
                  </div>
                  <label className="h-9 px-3 rounded-lg border border-zinc-200 bg-zinc-50 inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={newRepoPrivate}
                      onChange={(e) => setNewRepoPrivate(e.target.checked)}
                      className="rounded border-zinc-300"
                    />
                    Private repository
                  </label>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="submit"
                      disabled={creatingRepo}
                      className="h-9 px-4 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {creatingRepo ? 'Creating...' : 'Create Repository'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewRepoForm(false)}
                      className="h-9 px-3 rounded-lg border border-zinc-200 text-xs text-zinc-600 hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {/* Inline Passphrase Bar when AES-256-GCM Encryption is enabled */}
              {encryptionEnabled && (
                <div className="pt-4 border-t border-zinc-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <div className="flex items-center gap-2 text-xs text-zinc-700 shrink-0">
                    <KeyRound className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
                    <span className="font-medium">Vault Passphrase</span>
                  </div>
                  <div className="flex-1 flex items-center gap-2">
                    <input
                      type="password"
                      value={vaultPassphrase}
                      onChange={(e) => {
                        setVaultPassphrase(e.target.value);
                        setUploadNotice(null);
                      }}
                      placeholder="Enter passphrase to encrypt & decrypt files locally"
                      className="flex-1 h-9 px-3 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-mono text-zinc-950 focus:outline-none focus:bg-white focus:border-zinc-900"
                    />
                    <button
                      type="button"
                      onClick={generateStrongPassphrase}
                      className="h-9 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Generate
                    </button>
                    {vaultPassphrase && (
                      <button
                        type="button"
                        onClick={handleCopyPassphrase}
                        className="h-9 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copiedPassphrase ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedPassphrase ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Hidden File Input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void processUploadFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />

            {activeSection === 'vault' && (
              <>
                {/* Focal Anchor: Automatic Upload Dropzone */}
                <section aria-label="Upload files to GitHub">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (selectedRepo) fileInputRef.current?.click();
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && selectedRepo) {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      if (selectedRepo && e.dataTransfer.files.length > 0) {
                        void processUploadFiles(e.dataTransfer.files);
                      }
                    }}
                    className={`rounded-xl border border-dashed p-8 sm:p-10 text-center transition-colors cursor-pointer ${
                      isDragging
                        ? 'border-zinc-950 bg-zinc-100'
                        : 'border-zinc-300 bg-white hover:border-zinc-500'
                    } ${!selectedRepo ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    <Upload className="w-6 h-6 text-zinc-700 mx-auto mb-3" aria-hidden="true" />
                    <p className="text-sm font-semibold text-zinc-950">
                      Drop PDFs or files here to automatically store on GitHub
                    </p>
                    <p className="text-xs text-zinc-500 mt-1.5 font-mono">
                      {selectedRepo
                        ? `${selectedRepo.fullName} · ${selectedRepo.defaultBranch} · /${targetFolder || 'vault'} · ${
                            encryptionEnabled ? 'AES-256-GCM client-encrypted' : 'Direct commit'
                          } · Max 24 MB`
                        : 'Select or create a repository above to enable uploads'}
                    </p>
                  </div>

                  {uploadNotice && (
                    <div
                      role="alert"
                      className="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900"
                    >
                      {uploadNotice}
                    </div>
                  )}

                  {/* Active Upload Queue */}
                  {uploadTasks.length > 0 && (
                    <div className="mt-4 bg-white border border-zinc-200 rounded-xl overflow-hidden">
                      <div className="flex items-center justify-between px-4 py-2.5 border-b border-zinc-200 bg-zinc-50/60">
                        <span className="text-xs font-medium text-zinc-700">
                          Upload Activity
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setUploadTasks((prev) =>
                              prev.filter((t) => t.status === 'encrypting' || t.status === 'uploading'),
                            )
                          }
                          className="text-xs text-zinc-500 hover:text-zinc-950 cursor-pointer"
                        >
                          Clear finished
                        </button>
                      </div>
                      <ul className="divide-y divide-zinc-200">
                        {uploadTasks.map((task) => (
                          <li
                            key={task.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                          >
                            <div className="min-w-0 flex items-center gap-2.5">
                              <FileText className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
                              <span className="font-medium text-zinc-900 truncate">
                                {task.fileName}
                              </span>
                              <span className="text-zinc-400 font-mono tabular-nums shrink-0">
                                {formatBytes(task.size)}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              {task.status === 'encrypting' && (
                                <span className="text-amber-700 font-medium">Encrypting locally...</span>
                              )}
                              {task.status === 'uploading' && (
                                <span className="text-amber-700 font-medium">Committing to GitHub...</span>
                              )}
                              {task.status === 'synced' && (
                                <div className="flex items-center gap-2">
                                  <span className="text-emerald-700 font-medium">Synced</span>
                                  {task.commitSha && task.commitUrl && (
                                    <a
                                      href={task.commitUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-mono text-zinc-500 hover:text-zinc-950 underline underline-offset-2"
                                    >
                                      #{task.commitSha.slice(0, 7)}
                                    </a>
                                  )}
                                </div>
                              )}
                              {task.status === 'error' && (
                                <span className="text-red-700 font-medium">{task.error}</span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                {/* Stored Files Table */}
                <section aria-label="Stored repository files" className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="relative">
                        <Search
                          className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search stored files..."
                          className="h-9 w-56 sm:w-64 pl-8 pr-3 rounded-lg border border-zinc-200 bg-white text-xs text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900"
                        />
                      </div>

                      <div className="flex items-center gap-1 p-1 bg-zinc-200/60 rounded-lg">
                        {(
                          [
                            ['all', `All (${counts.total})`],
                            ['pdf', `PDFs (${counts.pdf})`],
                            ['encrypted', `Encrypted (${counts.encrypted})`],
                            ['other', 'Other'],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setFileFilter(key)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              fileFilter === key
                                ? 'bg-white text-zinc-950 shadow-sm'
                                : 'text-zinc-600 hover:text-zinc-950'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-zinc-500">
                      <span className="font-mono tabular-nums">
                        {formatBytes(counts.totalBytes)} stored
                      </span>
                      <button
                        type="button"
                        onClick={() => void loadFiles()}
                        disabled={loadingFiles || !selectedRepo}
                        className="h-9 px-3 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:text-zinc-950 hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        Sync
                      </button>
                    </div>
                  </div>

                  {filesError && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
                    >
                      {filesError}
                    </div>
                  )}

                  <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                    {loadingFiles ? (
                      <div className="divide-y divide-zinc-200">
                        {[1, 2, 3].map((row) => (
                          <div key={row} className="px-4 h-12 flex items-center justify-between">
                            <div className="h-3.5 w-48 bg-zinc-100 rounded" />
                            <div className="h-3.5 w-24 bg-zinc-100 rounded" />
                          </div>
                        ))}
                      </div>
                    ) : filteredFiles.length === 0 ? (
                      <div className="px-6 py-12 text-center space-y-3">
                        <FileText className="w-7 h-7 text-zinc-300 mx-auto" aria-hidden="true" />
                        <p className="text-sm font-medium text-zinc-900">
                          {files.length === 0
                            ? 'No files stored in this repository yet'
                            : 'No files match your current filter'}
                        </p>
                        <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                          {files.length === 0
                            ? 'Upload a PDF or file above to commit it directly to GitHub.'
                            : 'Try clearing the search query or switching back to All files.'}
                        </p>
                        {files.length === 0 && selectedRepo && (
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="h-9 px-4 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 transition-colors cursor-pointer"
                          >
                            Upload First File
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-zinc-200 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                              <th className="py-2.5 px-4">File</th>
                              <th className="py-2.5 px-4 hidden md:table-cell">Protection</th>
                              <th className="py-2.5 px-4 text-right">Size</th>
                              <th className="py-2.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200 text-sm">
                            {filteredFiles.map((file) => {
                              const isConfirmingDelete = confirmDeletePath === file.path;
                              const isDeleting = deletingPath === file.path;
                              const isDownloading = downloadingPath === file.path;

                              return (
                                <tr
                                  key={file.path}
                                  className="hover:bg-zinc-50/80 transition-colors"
                                >
                                  <td className="py-2.5 px-4 max-w-[340px]">
                                    <button
                                      type="button"
                                      onClick={() => setPreviewFile(file)}
                                      className="flex items-center gap-3 min-w-0 text-left group cursor-pointer"
                                    >
                                      {file.isEncrypted ? (
                                        <FileLock2
                                          className="w-4 h-4 text-emerald-700 shrink-0"
                                          aria-hidden="true"
                                        />
                                      ) : file.isPdf ? (
                                        <FileText
                                          className="w-4 h-4 text-zinc-700 shrink-0"
                                          aria-hidden="true"
                                        />
                                      ) : (
                                        <FileIcon
                                          className="w-4 h-4 text-zinc-400 shrink-0"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <div className="min-w-0">
                                        <div className="text-sm font-medium text-zinc-950 truncate group-hover:underline underline-offset-2">
                                          {file.displayName}
                                        </div>
                                        <div className="text-xs text-zinc-500 font-mono truncate">
                                          {file.folder ? `${file.folder}/` : '/'}
                                          <span className="mx-1.5" aria-hidden="true">
                                            ·
                                          </span>
                                          {file.sha.slice(0, 7)}
                                        </div>
                                      </div>
                                    </button>
                                  </td>

                                  <td className="py-2.5 px-4 hidden md:table-cell text-xs text-zinc-600 whitespace-nowrap">
                                    {file.isEncrypted ? (
                                      <span className="text-emerald-800 font-medium">
                                        AES-256-GCM Encrypted
                                      </span>
                                    ) : selectedRepo?.private ? (
                                      <span>Private GitHub Repo</span>
                                    ) : (
                                      <span>Public GitHub Repo</span>
                                    )}
                                  </td>

                                  <td className="py-2.5 px-4 text-right font-mono text-xs text-zinc-600 tabular-nums whitespace-nowrap">
                                    {formatBytes(file.size)}
                                  </td>

                                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                    {isConfirmingDelete ? (
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={isDeleting}
                                          onClick={() => void handleDeleteFile(file)}
                                          className="h-8 px-2.5 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                                        >
                                          {isDeleting ? 'Deleting...' : 'Confirm'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isDeleting}
                                          onClick={() => setConfirmDeletePath(null)}
                                          className="h-8 px-2.5 rounded-md border border-zinc-200 text-xs text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => setPreviewFile(file)}
                                          className="h-8 px-2.5 rounded-md text-xs font-medium text-zinc-700 hover:text-zinc-950 hover:bg-zinc-100 transition-colors cursor-pointer"
                                        >
                                          Preview
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isDownloading}
                                          onClick={() => void handleDownloadFile(file)}
                                          aria-label={`Download ${file.displayName}`}
                                          className="h-8 w-8 rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 transition-colors inline-flex items-center justify-center cursor-pointer"
                                        >
                                          <Download className="w-3.5 h-3.5" />
                                        </button>
                                        <a
                                          href={file.htmlUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          aria-label={`Open ${file.displayName} on GitHub`}
                                          className="h-8 w-8 rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 transition-colors inline-flex items-center justify-center"
                                        >
                                          <ExternalLink className="w-3.5 h-3.5" />
                                        </a>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeletePath(file.path)}
                                          aria-label={`Delete ${file.displayName}`}
                                          className="h-8 w-8 rounded-md text-zinc-500 hover:text-red-700 hover:bg-red-50 transition-colors inline-flex items-center justify-center cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {activeSection === 'commits' && (
              <section aria-label="GitHub commit history" className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">
                      Recent Storage Commits
                    </h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Every uploaded or removed file creates an auditable commit on GitHub.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadFiles()}
                    className="h-8 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                {commits.length === 0 ? (
                  <div className="p-10 text-center text-xs text-zinc-500">
                    No commits recorded on this branch yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-zinc-200 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                          <th className="py-2.5 px-4">Commit Message</th>
                          <th className="py-2.5 px-4">Author</th>
                          <th className="py-2.5 px-4">Date</th>
                          <th className="py-2.5 px-4 text-right">Revision</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 text-xs">
                        {commits.map((commit) => (
                          <tr key={commit.sha} className="hover:bg-zinc-50/80">
                            <td className="py-3 px-4 font-medium text-zinc-900">
                              {commit.message}
                            </td>
                            <td className="py-3 px-4 text-zinc-600">{commit.author}</td>
                            <td className="py-3 px-4 text-zinc-500 font-mono tabular-nums whitespace-nowrap">
                              {commit.date ? new Date(commit.date).toLocaleString() : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">
                              <a
                                href={commit.htmlUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-950 underline underline-offset-2"
                              >
                                #{commit.sha.slice(0, 7)}
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {activeSection === 'security' && (
              <section aria-label="Encryption and security settings" className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-5 h-5 text-emerald-700" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-zinc-950">
                      Client-Side AES-256-GCM Key Control
                    </h2>
                  </div>
                  <p className="text-xs text-zinc-600 leading-relaxed">
                    When encryption is active, GitVault derives a 256-bit AES-GCM key in your browser using PBKDF2-SHA256 (250,000 iterations) with a unique 16-byte salt and 12-byte IV per file. Your passphrase stays in React memory and is never sent to the server or GitHub.
                  </p>
                  <div className="space-y-3 pt-2">
                    <label htmlFor="security-passphrase" className="block text-xs font-medium text-zinc-700">
                      Active Vault Passphrase
                    </label>
                    <input
                      id="security-passphrase"
                      type="password"
                      value={vaultPassphrase}
                      onChange={(e) => setVaultPassphrase(e.target.value)}
                      placeholder="Set or update passphrase in memory"
                      className="w-full h-10 px-3 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-xs text-zinc-950 focus:outline-none focus:bg-white focus:border-zinc-900"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={generateStrongPassphrase}
                        className="h-9 px-3 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 cursor-pointer"
                      >
                        Generate Strong Passphrase
                      </button>
                      {vaultPassphrase && (
                        <button
                          type="button"
                          onClick={() => {
                            setVaultPassphrase('');
                            setEncryptionEnabled(false);
                          }}
                          className="h-9 px-3 rounded-lg border border-zinc-200 text-xs text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                        >
                          Clear Passphrase
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                  <h2 className="text-sm font-semibold text-zinc-950">
                    Active Storage Safeguards
                  </h2>
                  <ul className="divide-y divide-zinc-200 text-xs text-zinc-600">
                    <li className="py-3">
                      <span className="font-medium text-zinc-900 block">
                        Server-Isolated GitHub Credentials
                      </span>
                      Your GitHub OAuth or Personal Access Token never leaves the Express backend and is never persisted in browser localStorage.
                    </li>
                    <li className="py-3">
                      <span className="font-medium text-zinc-900 block">
                        Private Repository Default
                      </span>
                      Repositories created from GitVault default to private visibility, ensuring stored documents and PDFs remain inaccessible to the public.
                    </li>
                    <li className="py-3">
                      <span className="font-medium text-zinc-900 block">
                        Strict Path &amp; Size Validation
                      </span>
                      Uploaded filenames are sanitized to block path traversal, bounded to 25 MB, and verified with SHA-256 digests prior to commit.
                    </li>
                  </ul>
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-zinc-500">
          <span>GitVault — Minimal file &amp; PDF storage backed by GitHub</span>
          <span>Zero browser-persisted tokens · Web Crypto AES-256-GCM</span>
        </div>
      </footer>

      {sessionToken && selectedRepo && (
        <FilePreviewModal
          file={previewFile}
          sessionToken={sessionToken}
          owner={selectedRepo.owner}
          repo={selectedRepo.name}
          branch={selectedRepo.defaultBranch}
          vaultPassphrase={vaultPassphrase}
          onUnlockPassphrase={(pass) => setVaultPassphrase(pass)}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </div>
  );
}
