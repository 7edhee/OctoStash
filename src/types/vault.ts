export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface VaultFile {
  path: string;
  name: string;
  displayName: string;
  folder: string;
  sha: string;
  size: number;
  isEncrypted: boolean;
  extension: string;
  isPdf: boolean;
  htmlUrl: string;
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
  status: 'encrypting' | 'uploading' | 'synced' | 'error';
  targetPath?: string;
  commitSha?: string;
  commitUrl?: string;
  error?: string;
}
