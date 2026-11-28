export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

export interface RepoTarget {
  owner: string;
  name: string;
  fullName: string;
  branch: string;
  private?: boolean;
  htmlUrl: string;
  source: 'env' | 'git' | 'session';
}

export interface VaultStatus {
  requiresClaim: boolean;
  oauthConfigured: boolean;
  callbackUrl: string;
  repo: RepoTarget | null;
  githubTokenConfigured: boolean;
}

export interface VaultFile {
  path: string;
  repoPath: string;
  name: string;
  displayName: string;
  folder: string;
  sha: string | null;
  size: number;
  isEncrypted: boolean;
  extension: string;
  isPdf: boolean;
  syncState: 'synced' | 'local_only' | 'remote_only';
  updatedAt: string | null;
  htmlUrl: string | null;
}

export interface CommitItem {
  sha: string;
  message: string;
  date: string;
  author: string;
  htmlUrl: string;
}

export interface UploadTask {
  id: string;
  fileName: string;
  size: number;
  encrypted: boolean;
  status: 'encrypting' | 'uploading' | 'synced' | 'local' | 'error';
  targetPath?: string;
  commitSha?: string;
  commitUrl?: string;
  warning?: string;
  error?: string;
}
