import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AnimatePresence, motion, useReducedMotion} from 'motion/react';
import {
  ArrowDown,
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File as FileIcon,
  FileLock2,
  FileText,
  FolderGit2,
  FolderPlus,
  KeyRound,
  Lock,
  LockOpen,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {AdSlot} from './components/AdSlot';
import {ConnectPanel} from './components/ConnectPanel';
import {FilePreviewModal} from './components/FilePreviewModal';
import {FaqPage} from '../faq/FaqPage';
import {HowItWorksPage} from '../howitworks/HowItWorksPage';
import {PrivacyPolicyPage} from '../privacypolicy/PrivacyPolicyPage';
import {decryptVaultBytes, encryptFileForVault, formatBytes} from './lib/cryptoVault';
import {applyRouteSeo} from './lib/seo';
import type {
  CommitItem,
  GitHubUser,
  RepoTarget,
  UploadTask,
  VaultFile,
  VaultStatus,
} from './types/vault';

type ActiveSection = 'vault' | 'commits' | 'security';
type RoutePath = '/' | '/faq' | '/howitworks' | '/privacypolicy';
type FileFilter = 'all' | 'pdf' | 'encrypted' | 'other';

function resolveRoute(pathname: string): RoutePath {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalized === '/faq') return '/faq';
  if (normalized === '/howitworks' || normalized === '/how-it-works') return '/howitworks';
  if (normalized === '/privacypolicy' || normalized === '/privacy-policy') return '/privacypolicy';
  return '/';
}

export default function App() {
  // Ephemeral session token held strictly in React memory (never localStorage/sessionStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [sessionMode, setSessionMode] = useState<'github' | 'local'>('github');
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>({
    requiresClaim: true,
    oauthConfigured: false,
    callbackUrl: '',
    repo: null,
    githubTokenConfigured: false,
  });
  const [isConnecting, setIsConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Connected GitHub user & repos
  const [githubConnected, setGithubConnected] = useState(false);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [repos, setRepos] = useState<RepoTarget[]>([]);
  const [activeRepo, setActiveRepo] = useState<RepoTarget | null>(null);

  // Create new private repo (GitHub login mode)
  const [showNewRepoForm, setShowNewRepoForm] = useState(false);
  const [newRepoName, setNewRepoName] = useState('octostash-storage');
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [creatingRepo, setCreatingRepo] = useState(false);

  // Link GitHub Sync drawer (Local vault mode)
  const [showGitHubDrawer, setShowGitHubDrawer] = useState(false);
  const [linkRepoInput, setLinkRepoInput] = useState('');
  const [linkTokenInput, setLinkTokenInput] = useState('');
  const [showLinkToken, setShowLinkToken] = useState(false);
  const [linkingGitHub, setLinkingGitHub] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  // Workspace navigation & root route
  const [activeSection, setActiveSection] = useState<ActiveSection>('vault');
  const [currentRoute, setCurrentRoute] = useState<RoutePath>(() =>
    resolveRoute(window.location.pathname),
  );
  const [targetSubfolder, setTargetSubfolder] = useState('');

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
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Drag & drop + upload queue
  const [isWindowDragging, setIsWindowDragging] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dropzoneRef = useRef<HTMLDivElement | null>(null);
  const windowDragDepthRef = useRef(0);
  const loginSectionRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  // Preview, inline rename & inline delete confirmation
  const [previewFile, setPreviewFile] = useState<VaultFile | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/status');
      const data = (await res.json()) as VaultStatus;
      setVaultStatus(data);
      if (data.repo && !linkRepoInput) {
        setLinkRepoInput(data.repo.fullName);
      }
    } catch {
      // Ignore transient network errors
    }
  }, [linkRepoInput]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const loadFiles = useCallback(
    async (tokenOverride?: string) => {
      const token = tokenOverride ?? sessionToken;
      if (!token) return;
      setLoadingFiles(true);
      setFilesError(null);
      try {
        const res = await fetch('/api/files', {
          headers: {Authorization: `Bearer ${token}`},
        });
        const data = (await res.json()) as {
          files?: VaultFile[];
          commits?: CommitItem[];
          githubConnected?: boolean;
          repo?: RepoTarget | null;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Could not load stored files.');
        }
        setFiles(data.files || []);
        setCommits(data.commits || []);
        if (typeof data.githubConnected === 'boolean') {
          setGithubConnected(data.githubConnected);
        }
        if (data.repo !== undefined) {
          setActiveRepo(data.repo);
        }
      } catch (err) {
        setFilesError(err instanceof Error ? err.message : 'Failed to load repository storage.');
      } finally {
        setLoadingFiles(false);
      }
    },
    [sessionToken],
  );

  // Listen for OAuth popup postMessage (works for both initial Repo Login and linking in local mode)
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
        setLinkingGitHub(false);
        const msg = String(event.data.error || 'GitHub authorization cancelled.');
        setAuthError(msg);
        setLinkError(msg);
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS' && typeof event.data.exchangeCode === 'string') {
        try {
          const headers: Record<string, string> = {'Content-Type': 'application/json'};
          if (sessionToken) {
            headers.Authorization = `Bearer ${sessionToken}`;
          }
          const res = await fetch('/api/auth/github/exchange', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              exchangeCode: event.data.exchangeCode,
              repo: linkRepoInput.trim() || undefined,
            }),
          });
          const data = (await res.json()) as {
            sessionToken?: string;
            mode?: 'github' | 'local';
            githubConnected?: boolean;
            githubUser?: GitHubUser | null;
            repo?: RepoTarget | null;
            repos?: RepoTarget[];
            error?: string;
          };
          if (!res.ok || !data.sessionToken) {
            throw new Error(data.error || 'Could not complete GitHub login.');
          }

          setSessionToken(data.sessionToken);
          setSessionMode(data.mode || 'github');
          setGithubConnected(Boolean(data.githubConnected));
          setGithubUser(data.githubUser ?? null);
          setActiveRepo(data.repo ?? null);
          setRepos(data.repos || (data.repo ? [data.repo] : []));
          setShowGitHubDrawer(false);
          setAuthError(null);
          setLinkError(null);
          await loadFiles(data.sessionToken);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'GitHub connection failed.';
          setAuthError(msg);
          setLinkError(msg);
        } finally {
          setIsConnecting(false);
          setLinkingGitHub(false);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [sessionToken, linkRepoInput, loadFiles]);

  const handleRepoLogin = async (token: string, repoInput?: string) => {
    setIsConnecting(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/repo-login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({token, repo: repoInput}),
      });
      const data = (await res.json()) as {
        sessionToken?: string;
        mode?: 'github' | 'local';
        githubConnected?: boolean;
        githubUser?: GitHubUser | null;
        repo?: RepoTarget | null;
        repos?: RepoTarget[];
        error?: string;
      };
      if (!res.ok || !data.sessionToken) {
        throw new Error(data.error || 'Could not authenticate repository.');
      }
      setSessionToken(data.sessionToken);
      setSessionMode(data.mode || 'github');
      setGithubConnected(Boolean(data.githubConnected));
      setGithubUser(data.githubUser ?? null);
      setActiveRepo(data.repo ?? null);
      setRepos(data.repos || (data.repo ? [data.repo] : []));
      await loadFiles(data.sessionToken);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleOAuthLogin = async () => {
    setIsConnecting(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/github/url');
      const data = (await res.json()) as {url?: string; error?: string};
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'GitHub OAuth is not available.');
      }
      const popup = window.open(data.url, 'oauth_popup', 'width=620,height=720');
      if (!popup) {
        throw new Error('Popup blocked. Please allow popups and try again.');
      }
    } catch (err) {
      setIsConnecting(false);
      setAuthError(err instanceof Error ? err.message : 'Failed to start GitHub OAuth.');
    }
  };

  const handleLocalUnlock = async (passcode: string, isClaim: boolean) => {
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
        githubConnected?: boolean;
        githubUser?: GitHubUser | null;
        repo?: RepoTarget | null;
        repos?: RepoTarget[];
        error?: string;
      };
      if (!res.ok || !data.sessionToken) {
        throw new Error(data.error || 'Unable to unlock local vault.');
      }
      setSessionToken(data.sessionToken);
      setSessionMode('local');
      setGithubConnected(Boolean(data.githubConnected));
      setGithubUser(data.githubUser ?? null);
      setActiveRepo(data.repo ?? null);
      setRepos(data.repos || []);
      if (data.repo && !linkRepoInput) {
        setLinkRepoInput(data.repo.fullName);
      }
      await Promise.all([fetchStatus(), loadFiles(data.sessionToken)]);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to open local vault.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleSignOut = async () => {
    if (sessionToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {Authorization: `Bearer ${sessionToken}`},
      }).catch(() => undefined);
    }
    setSessionToken(null);
    setGithubConnected(false);
    setGithubUser(null);
    setRepos([]);
    setActiveRepo(null);
    setFiles([]);
    setCommits([]);
    setVaultPassphrase('');
    setUploadTasks([]);
    setActiveSection('vault');
    navigateTo('/');
    void fetchStatus();
  };

  useEffect(() => {
    applyRouteSeo(currentRoute);
  }, [currentRoute]);

  useEffect(() => {
    const onPopState = () => {
      setCurrentRoute(resolveRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = useCallback((route: RoutePath) => {
    if (window.location.pathname !== route) {
      window.history.pushState(null, '', route);
    }
    setCurrentRoute(route);
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, []);

  const scrollToLogin = () => {
    if (currentRoute !== '/') {
      navigateTo('/');
      setTimeout(() => {
        loginSectionRef.current?.scrollIntoView({behavior: 'smooth'});
        document.getElementById('login-token')?.focus();
      }, 60);
      return;
    }
    loginSectionRef.current?.scrollIntoView({behavior: 'smooth'});
    document.getElementById('login-token')?.focus();
  };

  const handleSelectRepo = async (fullName: string) => {
    if (!sessionToken || !fullName) return;
    setFilesError(null);
    setLoadingFiles(true);
    try {
      const res = await fetch('/api/github/select-repo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({repo: fullName}),
      });
      const data = (await res.json()) as {repo?: RepoTarget; error?: string};
      if (!res.ok || !data.repo) {
        throw new Error(data.error || 'Could not switch repository.');
      }
      setActiveRepo(data.repo);
      setGithubConnected(true);
      await loadFiles();
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Repository switch failed.');
      setLoadingFiles(false);
    }
  };

  const handleCreateRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !newRepoName.trim()) return;
    setCreatingRepo(true);
    setFilesError(null);
    try {
      const res = await fetch('/api/github/create-repo', {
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
      const data = (await res.json()) as {repo?: RepoTarget; error?: string};
      if (!res.ok || !data.repo) {
        throw new Error(data.error || 'Could not create repository.');
      }
      setRepos((prev) => [data.repo!, ...prev.filter((r) => r.fullName !== data.repo!.fullName)]);
      setActiveRepo(data.repo);
      setGithubConnected(true);
      setShowNewRepoForm(false);
      await loadFiles();
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Repository creation failed.');
    } finally {
      setCreatingRepo(false);
    }
  };

  const handleLinkGitHub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !linkTokenInput.trim()) return;
    setLinkingGitHub(true);
    setLinkError(null);
    try {
      const res = await fetch('/api/github/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          token: linkTokenInput.trim(),
          repo: linkRepoInput.trim(),
        }),
      });
      const data = (await res.json()) as {
        githubConnected?: boolean;
        githubUser?: GitHubUser | null;
        repo?: RepoTarget | null;
        repos?: RepoTarget[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'GitHub connection failed.');
      }
      setGithubConnected(Boolean(data.githubConnected));
      setGithubUser(data.githubUser ?? null);
      setActiveRepo(data.repo ?? null);
      setRepos(data.repos || (data.repo ? [data.repo] : []));
      setLinkTokenInput('');
      setShowGitHubDrawer(false);

      await fetch('/api/github/sync', {
        method: 'POST',
        headers: {Authorization: `Bearer ${sessionToken}`},
      }).catch(() => undefined);

      await loadFiles();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Failed to link GitHub repository.');
    } finally {
      setLinkingGitHub(false);
    }
  };

  const handleSyncPendingToGitHub = async () => {
    if (!sessionToken || !githubConnected) return;
    setSyncingAll(true);
    setFilesError(null);
    try {
      const res = await fetch('/api/github/sync', {
        method: 'POST',
        headers: {Authorization: `Bearer ${sessionToken}`},
      });
      const data = (await res.json()) as {errors?: string[]; error?: string};
      if (!res.ok) {
        throw new Error(data.error || 'GitHub sync failed.');
      }
      if (data.errors && data.errors.length > 0) {
        setFilesError(data.errors[0]);
      }
      await loadFiles();
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncingAll(false);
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
    if (!sessionToken) return;
    if (sessionMode === 'github' && !activeRepo) {
      setUploadNotice('Select or create a GitHub repository first.');
      return;
    }

    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    setUploadNotice(null);

    if (encryptionEnabled && vaultPassphrase.length < 4) {
      setUploadNotice('Enter an encryption passphrase (at least 4 characters) before uploading encrypted files.');
      return;
    }

    for (const file of incoming) {
      if (file.size === 0) {
        setUploadNotice(`Skipped empty file "${file.name}".`);
        continue;
      }
      if (file.size > 25 * 1024 * 1024) {
        setUploadNotice(`"${file.name}" exceeds the 25 MB upload limit.`);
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
          uploadFileName = `${file.name}.octostash`;
          setUploadTasks((prev) =>
            prev.map((t) => (t.id === taskId ? {...t, status: 'uploading'} : t)),
          );
        }

        const formData = new FormData();
        formData.append('folder', targetSubfolder.trim());
        formData.append('file', uploadBlob, uploadFileName);

        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: {Authorization: `Bearer ${sessionToken}`},
          body: formData,
        });

        const data = (await res.json()) as {
          repoPath?: string;
          syncState?: 'synced' | 'local_only';
          commitSha?: string;
          commitUrl?: string;
          syncWarning?: string;
          error?: string;
        };

        if (!res.ok || !data.repoPath) {
          throw new Error(data.error || 'Upload failed.');
        }

        setUploadTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: data.syncState === 'synced' ? 'synced' : 'local',
                  targetPath: data.repoPath,
                  commitSha: data.commitSha,
                  commitUrl: data.commitUrl,
                  warning: data.syncWarning,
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
    if (!sessionToken) return;

    if (file.isEncrypted && !vaultPassphrase) {
      setPreviewFile(file);
      return;
    }

    setDownloadingPath(file.path);
    setFilesError(null);
    try {
      const params = new URLSearchParams({path: file.path});
      const res = await fetch(`/api/files/raw?${params.toString()}`, {
        headers: {Authorization: `Bearer ${sessionToken}`},
      });
      if (!res.ok) {
        throw new Error('Could not download file.');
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
    if (!sessionToken) return;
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
          path: file.path,
          sha: file.sha || '',
        }),
      });
      const data = (await res.json()) as {error?: string};
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete file.');
      }
      setConfirmDeletePath(null);
      await loadFiles();
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeletingPath(null);
    }
  };

  const handleRenameFile = async (file: VaultFile) => {
    if (!sessionToken || !renameValue.trim()) return;
    setSavingRename(true);
    setFilesError(null);
    try {
      const res = await fetch('/api/files/rename', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          path: file.path,
          newName: renameValue.trim(),
          sha: file.sha || '',
        }),
      });
      const data = (await res.json()) as {error?: string};
      if (!res.ok) {
        throw new Error(data.error || 'Failed to rename file.');
      }
      setRenamingPath(null);
      setRenameValue('');
      await loadFiles();
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : 'Rename failed.');
    } finally {
      setSavingRename(false);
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
        file.repoPath.toLowerCase().includes(query)
      );
    });
  }, [files, fileFilter, searchQuery]);

  const counts = useMemo(() => {
    let pdf = 0;
    let encrypted = 0;
    let localOnly = 0;
    let totalBytes = 0;
    for (const f of files) {
      if (f.isPdf) pdf++;
      if (f.isEncrypted) encrypted++;
      if (f.syncState === 'local_only') localOnly++;
      totalBytes += f.size;
    }
    return {total: files.length, pdf, encrypted, localOnly, totalBytes};
  }, [files]);

  const canUpload = sessionMode === 'local' || Boolean(activeRepo);
  const processUploadFilesRef = useRef(processUploadFiles);
  processUploadFilesRef.current = processUploadFiles;

  useEffect(() => {
    const canAcceptWindowDrag =
      Boolean(sessionToken) && currentRoute === '/' && activeSection === 'vault' && canUpload;

    if (!canAcceptWindowDrag) {
      windowDragDepthRef.current = 0;
      setIsWindowDragging(false);
      setIsDragging(false);
      return;
    }

    const hasDraggedFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const resetDragState = () => {
      windowDragDepthRef.current = 0;
      setIsWindowDragging(false);
      setIsDragging(false);
    };

    const handleWindowDragEnter = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      windowDragDepthRef.current += 1;
      setIsWindowDragging(true);
    };

    const handleWindowDragOver = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      setIsWindowDragging(true);
    };

    const handleWindowDragLeave = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      windowDragDepthRef.current = Math.max(0, windowDragDepthRef.current - 1);
      if (windowDragDepthRef.current === 0) {
        setIsWindowDragging(false);
        setIsDragging(false);
      }
    };

    const handleWindowDrop = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) {
        resetDragState();
        return;
      }
      e.preventDefault();
      resetDragState();
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        void processUploadFilesRef.current(e.dataTransfer.files);
      }
    };

    window.addEventListener('dragenter', handleWindowDragEnter);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('drop', handleWindowDrop);
    window.addEventListener('dragend', resetDragState);
    window.addEventListener('blur', resetDragState);

    return () => {
      window.removeEventListener('dragenter', handleWindowDragEnter);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
      window.removeEventListener('dragend', resetDragState);
      window.removeEventListener('blur', resetDragState);
    };
  }, [sessionToken, currentRoute, activeSection, canUpload]);

  const dragStage = isDragging ? 'hover' : isWindowDragging ? 'window' : 'idle';

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-950">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-zinc-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('vault');
              navigateTo('/');
            }}
            className="text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0"
          >
            OctoStash
          </a>

          {sessionToken ? (
            <nav aria-label="Primary" className="hidden sm:flex items-center gap-6 text-sm font-medium">
              <button
                type="button"
                onClick={() => {
                  setActiveSection('vault');
                  navigateTo('/');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  currentRoute === '/' && activeSection === 'vault'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                Storage Files
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveSection('commits');
                  navigateTo('/');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  currentRoute === '/' && activeSection === 'commits'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                Commit Log
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveSection('security');
                  navigateTo('/');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  currentRoute === '/' && activeSection === 'security'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                Encryption
              </button>
              <a
                href="/faq"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/faq');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                  currentRoute === '/faq'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-950'
                }`}
              >
                FAQ
              </a>
            </nav>
          ) : (
            <nav aria-label="Primary" className="hidden sm:flex items-center gap-6 text-sm font-medium">
              <a
                href="/howitworks"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/howitworks');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                  currentRoute === '/howitworks'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                How It Works
              </a>
              <a
                href="/faq"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/faq');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                  currentRoute === '/faq'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                FAQ
              </a>
              <a
                href="/privacypolicy"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/privacypolicy');
                }}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                  currentRoute === '/privacypolicy'
                    ? 'text-zinc-950 border-b border-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                Privacy Policy
              </a>
            </nav>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {sessionToken ? (
              <button
                type="button"
                disabled={!canUpload}
                onClick={() => {
                  setActiveSection('vault');
                  navigateTo('/');
                  setTimeout(() => fileInputRef.current?.click(), 40);
                }}
                className="h-10 px-4 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Upload Files
              </button>
            ) : (
              <button
                type="button"
                onClick={scrollToLogin}
                className="h-10 px-4 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Repo Login
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 sm:py-10">
        {currentRoute === '/howitworks' ? (
          <div className="space-y-10">
            <HowItWorksPage
              onBack={() => navigateTo('/')}
              backLabel={sessionToken ? 'Back to Storage Files' : 'Back to Repo Login'}
            />
            <AdSlot
              slotId={import.meta.env.VITE_ADSENSE_SLOT_INFO as string | undefined}
              slotEnvName="VITE_ADSENSE_SLOT_INFO"
              label="Google AdSense · How It Works Banner"
            />
          </div>
        ) : currentRoute === '/faq' ? (
          <div className="space-y-10">
            <FaqPage
              onBack={() => navigateTo('/')}
              backLabel={sessionToken ? 'Back to Storage Files' : 'Back to Repo Login'}
            />
            <AdSlot
              slotId={import.meta.env.VITE_ADSENSE_SLOT_INFO as string | undefined}
              slotEnvName="VITE_ADSENSE_SLOT_INFO"
              label="Google AdSense · FAQ Banner"
            />
          </div>
        ) : currentRoute === '/privacypolicy' ? (
          <div className="space-y-10">
            <PrivacyPolicyPage
              onBack={() => navigateTo('/')}
              backLabel={sessionToken ? 'Back to Storage Files' : 'Back to Repo Login'}
            />
            <AdSlot
              slotId={import.meta.env.VITE_ADSENSE_SLOT_INFO as string | undefined}
              slotEnvName="VITE_ADSENSE_SLOT_INFO"
              label="Google AdSense · Privacy Policy Banner"
            />
          </div>
        ) : !sessionToken ? (
          <div className="space-y-10 pt-2">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
              <div className="lg:col-span-7 space-y-8">
                <div className="space-y-4">
                  <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-zinc-950 leading-[1.1] text-balance max-w-2xl">
                    Minimal secure storage backed by any GitHub repository.
                  </h1>
                  <p className="text-base text-zinc-600 leading-relaxed max-w-xl">
                    Sign in with your own GitHub repository to upload files up to 25 MB, encrypt them in your browser with AES-256-GCM, and commit automatically into <span className="font-mono text-sm text-zinc-900">storage/</span>.
                  </p>
                </div>

                <div id="workflow" className="divide-y divide-zinc-200 border-y border-zinc-200">
                  <div className="py-5">
                    <h2 className="text-sm font-semibold text-zinc-950">
                      01. Connect Any GitHub Repository
                    </h2>
                    <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                      Anyone can sign in with their own repository and Personal Access Token (or GitHub OAuth) to keep their uploaded files isolated inside their own repository.
                    </p>
                  </div>
                  <div id="encryption" className="py-5">
                    <h2 className="text-sm font-semibold text-zinc-950">
                      02. Any File Under 25 MB
                    </h2>
                    <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                      Drop PDFs, images, audio, video, archives, or code under 25 MB to commit them automatically into <span className="font-mono text-xs text-zinc-800">storage/</span> with inline preview and file renaming.
                    </p>
                  </div>
                  <div className="py-5">
                    <h2 className="text-sm font-semibold text-zinc-950">
                      03. Client-Side AES-256-GCM Encryption
                    </h2>
                    <p className="text-sm text-zinc-600 mt-1 leading-relaxed">
                      Optionally encrypt files in your browser before upload as <span className="font-mono text-xs text-zinc-800">.octostash</span> archives so neither the server nor GitHub sees plaintext bytes.
                    </p>
                  </div>
                </div>
              </div>

              <div ref={loginSectionRef} className="lg:col-span-5">
                <ConnectPanel
                  status={vaultStatus}
                  isSubmitting={isConnecting}
                  error={authError}
                  onRepoLogin={handleRepoLogin}
                  onOAuthLogin={handleOAuthLogin}
                  onLocalUnlock={handleLocalUnlock}
                />
              </div>
            </div>

            <AdSlot
              slotId={import.meta.env.VITE_ADSENSE_SLOT_LANDING as string | undefined}
              slotEnvName="VITE_ADSENSE_SLOT_LANDING"
              label="Google AdSense · Landing Display Banner"
            />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Mobile nav */}
            <div className="flex sm:hidden items-center gap-1 p-1 bg-zinc-200/70 rounded-lg">
              {(['vault', 'commits', 'security'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveSection(tab)}
                  className={`flex-1 py-2 px-3 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                    activeSection === tab ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-600'
                  }`}
                >
                  {tab === 'vault' ? 'Files' : tab === 'commits' ? 'Commits' : 'Encryption'}
                </button>
              ))}
            </div>

            {/* Storage & Repo Controls Bar */}
            <section
              aria-label="Repository storage and encryption controls"
              className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  {sessionMode === 'github' && githubUser ? (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={githubUser.avatarUrl}
                          alt={githubUser.login}
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 rounded-full border border-zinc-200 shrink-0"
                        />
                        <span className="text-sm font-semibold text-zinc-950 whitespace-nowrap">
                          @{githubUser.login}
                        </span>
                      </div>

                      <span className="text-zinc-300 hidden sm:inline" aria-hidden="true">
                        /
                      </span>

                      <div className="flex items-center gap-2 flex-wrap">
                        <label htmlFor="workspace-repo-select" className="sr-only">
                          Select GitHub repository
                        </label>
                        <select
                          id="workspace-repo-select"
                          value={activeRepo?.fullName || ''}
                          onChange={(e) => void handleSelectRepo(e.target.value)}
                          className="h-9 pl-3 pr-8 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-950 focus:outline-none focus:border-zinc-900 max-w-[260px]"
                        >
                          {repos.length === 0 ? (
                            <option value="">No writable repositories found</option>
                          ) : (
                            repos.map((r) => (
                              <option key={r.fullName} value={r.fullName}>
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
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-xs text-zinc-700 min-w-0">
                        <FolderGit2 className="w-4 h-4 text-zinc-500 shrink-0" aria-hidden="true" />
                        <span className="font-mono font-semibold text-zinc-950">storage/</span>
                        <span className="text-zinc-400" aria-hidden="true">
                          ·
                        </span>
                        {githubConnected && activeRepo ? (
                          <span className="text-emerald-800 font-medium truncate">
                            Auto-syncing to{' '}
                            <a
                              href={activeRepo.htmlUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono underline underline-offset-2"
                            >
                              {activeRepo.fullName}
                            </a>{' '}
                            ({activeRepo.branch})
                          </span>
                        ) : (
                          <span className="text-zinc-600">Host repository local storage</span>
                        )}
                      </div>

                      {githubConnected && counts.localOnly > 0 && (
                        <button
                          type="button"
                          disabled={syncingAll}
                          onClick={() => void handleSyncPendingToGitHub()}
                          className="h-8 px-3 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                          {syncingAll ? 'Pushing...' : `Push ${counts.localOnly} to GitHub`}
                        </button>
                      )}

                      {!githubConnected && (
                        <button
                          type="button"
                          onClick={() => setShowGitHubDrawer((prev) => !prev)}
                          className="h-8 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-800 hover:bg-zinc-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                          {showGitHubDrawer ? 'Close GitHub Sync' : 'Link GitHub Push'}
                        </button>
                      )}
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 justify-between lg:justify-end">
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <label htmlFor="subfolder-input" className="whitespace-nowrap">
                      Subfolder
                    </label>
                    <input
                      id="subfolder-input"
                      type="text"
                      value={targetSubfolder}
                      onChange={(e) => setTargetSubfolder(e.target.value)}
                      placeholder="root"
                      className="h-9 w-28 px-2.5 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900"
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
                    onClick={handleSignOut}
                    className="h-9 px-3 rounded-lg border border-zinc-200 text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              </div>

              {/* New Private Repo Form (GitHub mode) */}
              {sessionMode === 'github' && showNewRepoForm && (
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
                      placeholder="octostash-storage"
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

              {/* Inline GitHub Sync Linking Drawer (Local mode) */}
              {sessionMode === 'local' && showGitHubDrawer && !githubConnected && (
                <div className="pt-4 border-t border-zinc-200 space-y-3">
                  <p className="text-xs text-zinc-600">
                    Link a GitHub repository to automatically push files from <span className="font-mono text-zinc-800">storage/</span>.
                  </p>
                  {linkError && (
                    <div role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                      {linkError}
                    </div>
                  )}
                  <form onSubmit={handleLinkGitHub} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-5">
                      <label htmlFor="link-repo" className="block text-xs font-medium text-zinc-700 mb-1">
                        Repository (owner/repo or URL)
                      </label>
                      <input
                        id="link-repo"
                        type="text"
                        value={linkRepoInput}
                        onChange={(e) => setLinkRepoInput(e.target.value)}
                        placeholder="owner/repo or https://github.com/owner/repo"
                        required
                        className="w-full h-9 px-3 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-xs text-zinc-950 focus:outline-none focus:bg-white focus:border-zinc-900"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label htmlFor="link-token" className="block text-xs font-medium text-zinc-700 mb-1">
                        GitHub Token (Contents: Read &amp; write)
                      </label>
                      <div className="relative">
                        <input
                          id="link-token"
                          type={showLinkToken ? 'text' : 'password'}
                          value={linkTokenInput}
                          onChange={(e) => setLinkTokenInput(e.target.value)}
                          placeholder="github_pat_... or ghp_..."
                          required
                          className="w-full h-9 pl-3 pr-9 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-xs text-zinc-950 focus:outline-none focus:bg-white focus:border-zinc-900"
                        />
                        <button
                          type="button"
                          onClick={() => setShowLinkToken((prev) => !prev)}
                          aria-label={showLinkToken ? 'Hide token' : 'Show token'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                        >
                          {showLinkToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="submit"
                        disabled={linkingGitHub || !linkRepoInput.trim() || !linkTokenInput.trim()}
                        className="w-full h-9 px-3 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        {linkingGitHub ? 'Linking...' : 'Link & Sync'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Inline Encryption Passphrase Bar */}
              {encryptionEnabled && (
                <div className="pt-4 border-t border-zinc-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <div className="flex items-center gap-2 text-xs text-zinc-700 shrink-0">
                    <KeyRound className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
                    <span className="font-medium">Encryption Passphrase</span>
                  </div>
                  <div className="flex-1 flex items-center gap-2">
                    <input
                      type="password"
                      value={vaultPassphrase}
                      onChange={(e) => {
                        setVaultPassphrase(e.target.value);
                        setUploadNotice(null);
                      }}
                      placeholder="Passphrase used to encrypt & decrypt .octostash files locally"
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
                {/* Focal Anchor: Dropzone */}
                <section aria-label="Upload files">
                  <motion.div
                    ref={dropzoneRef}
                    role="button"
                    tabIndex={0}
                    animate={
                      prefersReducedMotion
                        ? undefined
                        : {
                            scale: dragStage === 'hover' ? 1.01 : dragStage === 'window' ? 1.005 : 1,
                          }
                    }
                    transition={{duration: 0.18, ease: [0.16, 1, 0.3, 1]}}
                    onClick={() => {
                      if (canUpload) fileInputRef.current?.click();
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && canUpload) {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    onDragEnter={(e) => {
                      if (canUpload && Array.from(e.dataTransfer?.types ?? []).includes('Files')) {
                        e.preventDefault();
                        setIsDragging(true);
                      }
                    }}
                    onDragOver={(e) => {
                      if (canUpload && Array.from(e.dataTransfer?.types ?? []).includes('Files')) {
                        e.preventDefault();
                        setIsDragging(true);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setIsDragging(false);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      windowDragDepthRef.current = 0;
                      setIsDragging(false);
                      setIsWindowDragging(false);
                      if (canUpload && e.dataTransfer.files.length > 0) {
                        void processUploadFiles(e.dataTransfer.files);
                      }
                    }}
                    className={`relative overflow-hidden rounded-xl border border-dashed p-8 sm:p-10 text-center transition-colors duration-150 cursor-pointer ${
                      dragStage === 'hover'
                        ? 'border-zinc-950 bg-zinc-100 shadow-sm'
                        : dragStage === 'window'
                          ? 'border-zinc-900 bg-zinc-50 shadow-sm'
                          : 'border-zinc-300 bg-white hover:border-zinc-500'
                    } ${!canUpload ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    <AnimatePresence>
                      {dragStage !== 'idle' && (
                        <motion.div
                          key="drag-brackets"
                          aria-hidden="true"
                          initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, scale: 0.96}}
                          animate={{opacity: 1, scale: 1}}
                          exit={prefersReducedMotion ? {opacity: 0} : {opacity: 0, scale: 0.96}}
                          transition={{duration: 0.16, ease: [0.16, 1, 0.3, 1]}}
                          className="pointer-events-none absolute inset-3"
                        >
                          <span className="absolute top-0 left-0 w-3.5 h-3.5 border-t-2 border-l-2 border-zinc-950 rounded-tl-sm" />
                          <span className="absolute top-0 right-0 w-3.5 h-3.5 border-t-2 border-r-2 border-zinc-950 rounded-tr-sm" />
                          <span className="absolute bottom-0 left-0 w-3.5 h-3.5 border-b-2 border-l-2 border-zinc-950 rounded-bl-sm" />
                          <span className="absolute bottom-0 right-0 w-3.5 h-3.5 border-b-2 border-r-2 border-zinc-950 rounded-br-sm" />
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <motion.div
                      animate={
                        prefersReducedMotion
                          ? undefined
                          : dragStage === 'hover'
                            ? {scale: 1.08, y: 2}
                            : dragStage === 'window'
                              ? {scale: 1.04, y: [0, -5, 0]}
                              : {scale: 1, y: 0}
                      }
                      transition={
                        dragStage === 'window' && !prefersReducedMotion
                          ? {
                              y: {repeat: Infinity, duration: 1.1, ease: 'easeInOut'},
                              scale: {duration: 0.16, ease: [0.16, 1, 0.3, 1]},
                            }
                          : {duration: 0.16, ease: [0.16, 1, 0.3, 1]}
                      }
                      className={`w-11 h-11 rounded-xl mx-auto mb-3 flex items-center justify-center transition-colors duration-150 ${
                        dragStage === 'idle'
                          ? 'bg-zinc-100 text-zinc-700'
                          : 'bg-zinc-950 text-white'
                      }`}
                    >
                      {dragStage === 'idle' ? (
                        <Upload className="w-5 h-5" aria-hidden="true" />
                      ) : (
                        <ArrowDown className="w-5 h-5" aria-hidden="true" />
                      )}
                    </motion.div>

                    <AnimatePresence mode="wait">
                      <motion.p
                        key={dragStage}
                        initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, y: 4}}
                        animate={{opacity: 1, y: 0}}
                        exit={prefersReducedMotion ? {opacity: 0} : {opacity: 0, y: -4}}
                        transition={{duration: 0.14, ease: [0.16, 1, 0.3, 1]}}
                        className="text-sm font-semibold text-zinc-950"
                      >
                        {!canUpload
                          ? 'Select or create a repository above to start uploading'
                          : dragStage === 'hover'
                            ? 'Release to upload directly into storage/'
                            : dragStage === 'window'
                              ? 'File detected — drag here and release to upload'
                              : 'Drop any files here (PDFs, images, archives, documents) to store in your repo'}
                      </motion.p>
                    </AnimatePresence>

                    <p className="text-xs text-zinc-500 mt-1.5 font-mono">
                      storage/{targetSubfolder ? `${targetSubfolder}/` : ''} ·{' '}
                      {activeRepo
                        ? `${activeRepo.fullName} (${activeRepo.branch})`
                        : 'Local repo storage'}{' '}
                      · {encryptionEnabled ? 'AES-256-GCM Encrypted' : 'Direct'} · Any file under 25 MB
                    </p>
                  </motion.div>

                  {uploadNotice && (
                    <div
                      role="alert"
                      className="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900"
                    >
                      {uploadNotice}
                    </div>
                  )}

                  {uploadTasks.length > 0 && (
                    <div className="mt-4 bg-white border border-zinc-200 rounded-xl overflow-hidden">
                      <div className="flex items-center justify-between px-4 py-2.5 border-b border-zinc-200 bg-zinc-50/60">
                        <span className="text-xs font-medium text-zinc-700">Upload Activity</span>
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
                          <li key={task.id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
                            <div className="min-w-0 flex items-center gap-2.5">
                              <FileText className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
                              <span className="font-medium text-zinc-900 truncate">{task.fileName}</span>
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
                                  <span className="text-emerald-700 font-medium">Synced to GitHub</span>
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
                              {task.status === 'local' && (
                                <span className="text-zinc-700 font-medium">
                                  Saved in {task.targetPath}
                                  {task.warning ? ` (${task.warning})` : ''}
                                </span>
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
                <section aria-label="Stored files" className="space-y-3">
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
                      <span className="font-mono tabular-nums">{formatBytes(counts.totalBytes)} stored</span>
                      <button
                        type="button"
                        onClick={() => void loadFiles()}
                        disabled={loadingFiles}
                        className="h-9 px-3 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:text-zinc-950 hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        Refresh
                      </button>
                    </div>
                  </div>

                  {filesError && (
                    <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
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
                            ? 'No files stored in storage/ yet'
                            : 'No files match your current filter'}
                        </p>
                        <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                          {files.length === 0
                            ? 'Drop any file under 25 MB above to commit it directly into storage/.'
                            : 'Clear your search query or switch back to All files.'}
                        </p>
                        {files.length === 0 && canUpload && (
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
                              <th className="py-2.5 px-4 hidden sm:table-cell">Storage</th>
                              <th className="py-2.5 px-4 text-right">Size</th>
                              <th className="py-2.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200 text-sm">
                            {filteredFiles.map((file) => {
                              const isConfirmingDelete = confirmDeletePath === file.path;
                              const isDeleting = deletingPath === file.path;
                              const isDownloading = downloadingPath === file.path;
                              const isRenaming = renamingPath === file.path;

                              return (
                                <tr key={file.path} className="hover:bg-zinc-50/80 transition-colors">
                                  <td className="py-2.5 px-4 max-w-[320px]">
                                    {isRenaming ? (
                                      <form
                                        onSubmit={(e) => {
                                          e.preventDefault();
                                          void handleRenameFile(file);
                                        }}
                                        className="flex items-center gap-2"
                                      >
                                        <input
                                          type="text"
                                          value={renameValue}
                                          onChange={(e) => setRenameValue(e.target.value)}
                                          autoFocus
                                          required
                                          onKeyDown={(e) => {
                                            if (e.key === 'Escape') {
                                              setRenamingPath(null);
                                              setRenameValue('');
                                            }
                                          }}
                                          className="h-8 flex-1 min-w-[140px] px-2.5 rounded-md border border-zinc-300 bg-white text-xs font-medium text-zinc-950 focus:outline-none focus:border-zinc-950"
                                        />
                                        <button
                                          type="submit"
                                          disabled={savingRename || !renameValue.trim()}
                                          className="h-8 px-2.5 rounded-md bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                                        >
                                          {savingRename ? 'Saving...' : 'Save'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={savingRename}
                                          onClick={() => {
                                            setRenamingPath(null);
                                            setRenameValue('');
                                          }}
                                          className="h-8 px-2 rounded-md border border-zinc-200 text-xs text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </form>
                                    ) : (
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
                                            {file.repoPath}
                                          </div>
                                        </div>
                                      </button>
                                    )}
                                  </td>

                                  <td className="py-2.5 px-4 hidden md:table-cell text-xs whitespace-nowrap">
                                    {file.isEncrypted ? (
                                      <span className="text-emerald-800 font-medium">AES-256-GCM Encrypted</span>
                                    ) : (
                                      <span className="text-zinc-600">Standard</span>
                                    )}
                                  </td>

                                  <td className="py-2.5 px-4 hidden sm:table-cell text-xs whitespace-nowrap">
                                    {file.syncState === 'synced' ? (
                                      <span className="text-emerald-800 font-medium">Synced to GitHub</span>
                                    ) : file.syncState === 'remote_only' ? (
                                      <span className="text-zinc-600">GitHub remote</span>
                                    ) : (
                                      <span className="text-zinc-500">Repo storage/</span>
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
                                          onClick={() => {
                                            setConfirmDeletePath(null);
                                            setRenamingPath(file.path);
                                            setRenameValue(file.displayName);
                                          }}
                                          aria-label={`Rename ${file.displayName}`}
                                          className="h-8 w-8 rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 transition-colors inline-flex items-center justify-center cursor-pointer"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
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
                                        {file.htmlUrl && (
                                          <a
                                            href={file.htmlUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label={`Open ${file.displayName} on GitHub`}
                                            className="h-8 w-8 rounded-md text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 transition-colors inline-flex items-center justify-center"
                                          >
                                            <ExternalLink className="w-3.5 h-3.5" />
                                          </a>
                                        )}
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
                    <h2 className="text-sm font-semibold text-zinc-950">Storage Commit Log</h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {githubConnected && activeRepo
                        ? `Commits in ${activeRepo.fullName} under storage/`
                        : 'Connect a GitHub repository to view commit history.'}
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
                    {githubConnected
                      ? 'No commits recorded under storage/ on this branch yet.'
                      : 'GitHub sync is not linked yet.'}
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
                            <td className="py-3 px-4 font-medium text-zinc-900">{commit.message}</td>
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
                      Client-Side AES-256-GCM Encryption
                    </h2>
                  </div>
                  <p className="text-xs text-zinc-600 leading-relaxed">
                    When enabled, files are encrypted in your browser with PBKDF2-SHA256 (250,000 iterations) and a unique 16-byte salt and 12-byte IV per file before being committed to <span className="font-mono text-zinc-800">storage/</span> on GitHub.
                  </p>
                  <div className="space-y-3 pt-2">
                    <label htmlFor="security-passphrase" className="block text-xs font-medium text-zinc-700">
                      Active Encryption Passphrase
                    </label>
                    <input
                      id="security-passphrase"
                      type="password"
                      value={vaultPassphrase}
                      onChange={(e) => setVaultPassphrase(e.target.value)}
                      placeholder="Set or update encryption passphrase in memory"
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
                  <h2 className="text-sm font-semibold text-zinc-950">Session &amp; Storage Safeguards</h2>
                  <ul className="divide-y divide-zinc-200 text-xs text-zinc-600">
                    <li className="py-3">
                      <span className="font-medium text-zinc-900 block">
                        Per-User Isolated Repo Sessions
                      </span>
                      Each GitHub repo login is strictly isolated in server memory and accesses only that user’s authenticated GitHub repositories.
                    </li>
                    <li className="py-3">
                      <span className="font-medium text-zinc-900 block">
                        Zero Browser-Persisted Tokens
                      </span>
                      Session tokens stay in React memory, GitHub access tokens stay on the server, and encryption passphrases never leave your browser.
                    </li>
                    <li className="py-3">
                      <span className="font-medium text-zinc-900 block">
                        25 MB Bound &amp; Path Sanitization
                      </span>
                      Filenames and paths are strictly validated under <span className="font-mono">storage/</span> and bounded to 25 MB per file.
                    </li>
                  </ul>
                </div>
              </section>
            )}

            <AdSlot
              slotId={import.meta.env.VITE_ADSENSE_SLOT_WORKSPACE as string | undefined}
              slotEnvName="VITE_ADSENSE_SLOT_WORKSPACE"
              label="Google AdSense · Workspace Footer Banner"
              className="pt-2"
            />
          </div>
        )}
      </main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 py-10 space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-6 space-y-2.5">
              <h2 className="text-xs font-semibold text-zinc-950">About Us</h2>
              <p className="text-xs text-zinc-600 leading-relaxed max-w-md">
                OctoStash is a minimal, privacy-focused file storage app built by{' '}
                <span className="font-medium text-zinc-900">7edhee</span>. It turns any GitHub
                repository into isolated cloud storage for files up to 25 MB, with optional
                in-browser AES-256-GCM encryption and zero persistent tracking.
              </p>
            </div>

            <div className="md:col-span-3 space-y-2.5">
              <h2 className="text-xs font-semibold text-zinc-950">Contact</h2>
              <div className="space-y-1.5 text-xs text-zinc-600">
                <div className="flex items-center gap-2">
                  <a
                    href="mailto:7e.adithyan@gmail.com"
                    className="font-mono text-zinc-800 hover:text-zinc-950 underline underline-offset-2"
                  >
                    7e.adithyan@gmail.com
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText('7e.adithyan@gmail.com').catch(() => undefined);
                      setCopiedEmail(true);
                      setTimeout(() => setCopiedEmail(false), 1800);
                    }}
                    className="text-zinc-500 hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedEmail ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-zinc-500">Maintained by 7edhee</p>
              </div>
            </div>

            <div className="md:col-span-3 space-y-2.5">
              <h2 className="text-xs font-semibold text-zinc-950">Pages</h2>
              <nav aria-label="Footer" className="flex flex-col items-start gap-2 text-xs text-zinc-600">
                <a
                  href="/howitworks"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateTo('/howitworks');
                  }}
                  className={`hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0 ${
                    currentRoute === '/howitworks' ? 'text-zinc-950 font-medium' : ''
                  }`}
                >
                  How It Works
                </a>
                <a
                  href="/faq"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateTo('/faq');
                  }}
                  className={`hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0 ${
                    currentRoute === '/faq' ? 'text-zinc-950 font-medium' : ''
                  }`}
                >
                  FAQ
                </a>
                <a
                  href="/privacypolicy"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateTo('/privacypolicy');
                  }}
                  className={`hover:text-zinc-950 transition-colors whitespace-nowrap shrink-0 ${
                    currentRoute === '/privacypolicy' ? 'text-zinc-950 font-medium' : ''
                  }`}
                >
                  Privacy Policy
                </a>
              </nav>
            </div>
          </div>

          <div className="pt-6 border-t border-zinc-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
            <span>OctoStash — GitHub repository file storage</span>
            <span>
              Made by <span className="font-medium text-zinc-700">7edhee</span>
            </span>
          </div>
        </div>
      </footer>

      {sessionToken && (
        <FilePreviewModal
          file={previewFile}
          sessionToken={sessionToken}
          vaultPassphrase={vaultPassphrase}
          onUnlockPassphrase={(pass) => setVaultPassphrase(pass)}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </div>
  );
}
