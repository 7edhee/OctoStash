import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type {NextFunction, Request, Response} from 'express';
import multer from 'multer';
import {normalizeSeoRoute, OG_IMAGE_PATH, ROUTE_SEO} from './src/lib/seoData';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EXCHANGE_TTL_MS = 60 * 1000; // 60 seconds
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024 + 64 * 1024; // 25 MB + encryption header headroom

const STORAGE_DIR = path.resolve(__dirname, 'storage');
const AUTH_STATE_FILE = path.resolve(__dirname, '.vault-auth.json');

interface RepoTarget {
  owner: string;
  name: string;
  fullName: string;
  branch: string;
  private?: boolean;
  htmlUrl: string;
  source: 'env' | 'git' | 'session';
}

interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

interface SessionRecord {
  mode: 'github' | 'local';
  createdAt: number;
  expiresAt: number;
  githubToken: string | null;
  githubUser: GitHubUser | null;
  repo: RepoTarget | null;
}

interface PendingExchange {
  githubToken: string;
  githubUser: GitHubUser;
  expiresAt: number;
}

interface AuthenticatedRequest extends Request {
  session?: SessionRecord;
  sessionToken?: string;
}

interface StoredAuthFile {
  salt: string;
  hash: string;
  createdAt: string;
}

const sessions = new Map<string, SessionRecord>();
const oauthStates = new Map<string, number>();
const pendingExchanges = new Map<string, PendingExchange>();

fs.mkdirSync(STORAGE_DIR, {recursive: true});

setInterval(() => {
  const now = Date.now();
  for (const [key, session] of sessions.entries()) {
    if (session.expiresAt <= now) {
      sessions.delete(key);
    }
  }
  for (const [state, expiresAt] of oauthStates.entries()) {
    if (expiresAt <= now) {
      oauthStates.delete(state);
    }
  }
  for (const [code, exchange] of pendingExchanges.entries()) {
    if (exchange.expiresAt <= now) {
      pendingExchanges.delete(code);
    }
  }
}, 60_000).unref();

function getAppBaseUrl(): string {
  const raw = process.env.APP_URL;
  if (raw && raw !== 'MY_APP_URL' && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function getCallbackUrl(): string {
  return `${getAppBaseUrl()}/auth/callback`;
}

function isOAuthConfigured(): boolean {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  return Boolean(clientId && clientSecret);
}

function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value) && value !== '.' && value !== '..';
}

function isValidBranch(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z0-9._/-]{1,150}$/.test(value) &&
    !value.includes('..') &&
    !value.startsWith('/') &&
    !value.endsWith('/')
  );
}

function isValidRelativeStoragePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) {
    return false;
  }
  if (value.startsWith('/') || value.endsWith('/') || value.includes('\\') || value.includes('\0')) {
    return false;
  }
  const segments = value.split('/');
  return segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..' && !seg.startsWith('.'));
}

function resolveInsideStorage(relPath: string): string {
  if (!isValidRelativeStoragePath(relPath)) {
    throw new Error('Invalid storage path');
  }
  const resolved = path.resolve(STORAGE_DIR, relPath);
  if (!resolved.startsWith(STORAGE_DIR + path.sep)) {
    throw new Error('Path traversal blocked');
  }
  return resolved;
}

function parseRepoIdentifier(raw: unknown): {owner: string; repo: string} | null {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;

  const sshMatch = /^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/i.exec(trimmed);
  if (sshMatch) {
    const [, owner, repo] = sshMatch;
    return isValidSlug(owner) && isValidSlug(repo) ? {owner, repo} : null;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.toLowerCase() !== 'github.com') {
        return null;
      }
      trimmed = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    } catch {
      return null;
    }
  } else {
    trimmed = trimmed.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  }

  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!isValidSlug(owner) || !isValidSlug(repo)) return null;
  return {owner, repo};
}

function detectGitRemoteFromDisk(): {owner: string; repo: string; branch: string} | null {
  try {
    const gitConfigPath = path.join(__dirname, '.git', 'config');
    if (!fs.existsSync(gitConfigPath)) return null;
    const configText = fs.readFileSync(gitConfigPath, 'utf8');
    const originMatch = /\[remote\s+"origin"\][\s\S]*?url\s*=\s*([^\r\n]+)/i.exec(configText);
    if (!originMatch) return null;
    const parsed = parseRepoIdentifier(originMatch[1]);
    if (!parsed) return null;

    let branch = 'main';
    const headPath = path.join(__dirname, '.git', 'HEAD');
    if (fs.existsSync(headPath)) {
      const headText = fs.readFileSync(headPath, 'utf8').trim();
      const refMatch = /^ref:\s*refs\/heads\/(.+)$/.exec(headText);
      if (refMatch && isValidBranch(refMatch[1])) {
        branch = refMatch[1];
      }
    }
    return {owner: parsed.owner, repo: parsed.repo, branch};
  } catch {
    return null;
  }
}

function detectDefaultRepoTarget(): RepoTarget | null {
  const envRepo = parseRepoIdentifier(process.env.GITHUB_REPO || '');
  const envBranch = process.env.GITHUB_BRANCH?.trim() || '';
  if (envRepo) {
    const branch = isValidBranch(envBranch) ? envBranch : 'main';
    return {
      owner: envRepo.owner,
      name: envRepo.repo,
      fullName: `${envRepo.owner}/${envRepo.repo}`,
      branch,
      htmlUrl: `https://github.com/${envRepo.owner}/${envRepo.repo}`,
      source: 'env',
    };
  }

  const gitRemote = detectGitRemoteFromDisk();
  if (gitRemote) {
    return {
      owner: gitRemote.owner,
      name: gitRemote.repo,
      fullName: `${gitRemote.owner}/${gitRemote.repo}`,
      branch: isValidBranch(envBranch) ? envBranch : gitRemote.branch,
      htmlUrl: `https://github.com/${gitRemote.owner}/${gitRemote.repo}`,
      source: 'git',
    };
  }

  return null;
}

function readClaimedPasscode(): StoredAuthFile | null {
  try {
    if (!fs.existsSync(AUTH_STATE_FILE)) return null;
    const raw = fs.readFileSync(AUTH_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredAuthFile;
    if (parsed && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function hashPasscode(passcode: string, saltHex?: string): {salt: string; hash: string} {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64);
  return {salt, hash: derived.toString('hex')};
}

function verifyPasscode(passcode: string): boolean {
  const envPasscode = process.env.VAULT_PASSCODE?.trim();
  if (envPasscode) {
    const a = crypto.createHash('sha256').update(passcode).digest();
    const b = crypto.createHash('sha256').update(envPasscode).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const claimed = readClaimedPasscode();
  if (!claimed) return false;
  const check = hashPasscode(passcode, claimed.salt);
  const a = Buffer.from(check.hash, 'hex');
  const b = Buffer.from(claimed.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sanitizeSubfolder(folder: unknown): string {
  if (typeof folder !== 'string' || !folder.trim()) {
    return '';
  }
  const cleanSegments = folder
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..' && /^[a-zA-Z0-9._-]{1,64}$/.test(s) && !s.startsWith('.'));

  return cleanSegments.join('/');
}

function sanitizeFileName(rawName: string): string {
  const base = path.posix.basename(rawName.replace(/\\/g, '/')).trim();
  const cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[^\w.\- ()]/g, '_')
    .replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `upload-${Date.now()}`;
  }
  return cleaned.slice(0, 180);
}

function encodeRepoPath(repoPath: string): string {
  return repoPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function getEncryptedSuffix(baseName: string): '.octostash' | '.gitvault' | '' {
  if (baseName.endsWith('.octostash')) return '.octostash';
  if (baseName.endsWith('.gitvault')) return '.gitvault';
  return '';
}

async function githubFetch(githubToken: string, apiPath: string, init: RequestInit = {}): Promise<globalThis.Response> {
  const url = `https://api.github.com${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${githubToken}`);
  headers.set('Accept', headers.get('Accept') || 'application/vnd.github+json');
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  headers.set('User-Agent', 'OctoStash-Storage');

  return fetch(url, {
    ...init,
    headers,
  });
}

async function fetchGitHubUser(githubToken: string): Promise<GitHubUser> {
  const res = await githubFetch(githubToken, '/user');
  if (!res.ok) {
    throw new Error(`GitHub authentication failed (${res.status})`);
  }
  const data = (await res.json()) as {
    login: string;
    name?: string | null;
    avatar_url: string;
    html_url: string;
  };
  return {
    login: data.login,
    name: data.name ?? null,
    avatarUrl: data.avatar_url,
    htmlUrl: data.html_url,
  };
}

async function fetchWritableRepos(githubToken: string): Promise<RepoTarget[]> {
  const res = await githubFetch(
    githubToken,
    '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator',
  );
  if (!res.ok) {
    return [];
  }
  const list = (await res.json()) as Array<{
    name: string;
    full_name: string;
    private: boolean;
    default_branch: string;
    html_url: string;
    owner: {login: string};
    permissions?: {push?: boolean};
  }>;
  return list
    .filter((r) => r.permissions?.push !== false)
    .map((r) => ({
      owner: r.owner.login,
      name: r.name,
      fullName: r.full_name,
      branch: r.default_branch || 'main',
      private: r.private,
      htmlUrl: r.html_url,
      source: 'session' as const,
    }));
}

async function verifyGitHubRepo(
  githubToken: string,
  owner: string,
  repo: string,
  branchOverride?: string,
  source: 'env' | 'git' | 'session' = 'session',
): Promise<RepoTarget> {
  const res = await githubFetch(
    githubToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {message?: string};
    throw new Error(data.message || `Cannot access ${owner}/${repo} on GitHub.`);
  }
  const r = (await res.json()) as {
    name: string;
    full_name: string;
    private: boolean;
    default_branch: string;
    html_url: string;
    owner: {login: string};
    permissions?: {push?: boolean};
  };
  if (r.permissions?.push === false) {
    throw new Error(`Token does not have write permission on ${r.full_name}.`);
  }
  return {
    owner: r.owner.login,
    name: r.name,
    fullName: r.full_name,
    branch: branchOverride || r.default_branch || 'main',
    private: r.private,
    htmlUrl: r.html_url,
    source,
  };
}

async function walkLocalStorage(dir: string, baseRel = ''): Promise<Array<{
  path: string;
  size: number;
  updatedAt: string;
}>> {
  if (!fs.existsSync(dir)) return [];
  const entries = await fs.promises.readdir(dir, {withFileTypes: true});
  const results: Array<{path: string; size: number; updatedAt: string}> = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (!full.startsWith(STORAGE_DIR + path.sep)) continue;

    if (entry.isDirectory()) {
      const nested = await walkLocalStorage(full, rel);
      results.push(...nested);
    } else if (entry.isFile()) {
      const stat = await fs.promises.stat(full);
      results.push({
        path: rel,
        size: stat.size,
        updatedAt: stat.mtime.toISOString(),
      });
    }
  }
  return results;
}

async function uploadBufferToGitHub(
  githubToken: string,
  repo: RepoTarget,
  relPath: string,
  buffer: Buffer,
  overwrite = false,
): Promise<{
  sha: string;
  commitSha: string;
  commitUrl: string;
  htmlUrl: string;
}> {
  const remotePath = `storage/${relPath}`;
  let existingSha: string | undefined;

  const checkRes = await githubFetch(
    githubToken,
    `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(remotePath)}?ref=${encodeURIComponent(repo.branch)}`,
  );

  if (checkRes.ok) {
    const existing = (await checkRes.json()) as {sha?: string};
    if (overwrite && existing.sha) {
      existingSha = existing.sha;
    } else if (existing.sha) {
      existingSha = existing.sha;
    }
  }

  const putRes = await githubFetch(
    githubToken,
    `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(remotePath)}`,
    {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        message: `Store ${path.posix.basename(relPath)} in storage/`,
        content: buffer.toString('base64'),
        branch: repo.branch,
        ...(existingSha ? {sha: existingSha} : {}),
      }),
    },
  );

  const putData = (await putRes.json()) as {
    content?: {sha: string; html_url: string};
    commit?: {sha: string; html_url: string};
    message?: string;
  };

  if (!putRes.ok || !putData.content) {
    throw new Error(putData.message || `GitHub upload failed (${putRes.status})`);
  }

  return {
    sha: putData.content.sha,
    commitSha: putData.commit?.sha || '',
    commitUrl: putData.commit?.html_url || '',
    htmlUrl: putData.content.html_url,
  };
}

function createSession(
  mode: 'github' | 'local',
  githubToken: string | null,
  githubUser: GitHubUser | null,
  repo: RepoTarget | null,
): string {
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(sessionToken, {
    mode,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    githubToken,
    githubUser,
    repo,
  });
  return sessionToken;
}

function requireSession(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Authentication required'});
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) {
      sessions.delete(token);
    }
    res.status(401).json({error: 'Session expired or invalid'});
    return;
  }
  req.session = session;
  req.sessionToken = token;
  next();
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({limit: '1mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  app.get('/ads.txt', (_req, res) => {
    const rawClient = process.env.VITE_ADSENSE_CLIENT_ID?.trim() || 'ca-pub-4880181186821973';
    const match = /^ca-pub-(\d{10,20})$/.exec(rawClient);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (match) {
      res.send(`google.com, pub-${match[1]}, DIRECT, f08c47fec0942fa0\n`);
      return;
    }
    res.status(404).send('Not configured\n');
  });

  const getBaseUrl = (req: Request): string => {
    const envUrl = process.env.APP_URL?.trim().replace(/\/+$/, '');
    if (envUrl) return envUrl;
    const host = req.get('host');
    return host ? `${req.protocol}://${host}` : 'http://localhost:3000';
  };

  app.get('/robots.txt', (req, res) => {
    const baseUrl = getBaseUrl(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /auth/',
        `Sitemap: ${baseUrl}/sitemap.xml`,
        '',
      ].join('\n'),
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = getBaseUrl(req);
    const urls = [
      {loc: `${baseUrl}/`, priority: '1.0', changefreq: 'weekly'},
      {loc: `${baseUrl}/howitworks`, priority: '0.8', changefreq: 'monthly'},
      {loc: `${baseUrl}/faq`, priority: '0.8', changefreq: 'monthly'},
      {loc: `${baseUrl}/privacypolicy`, priority: '0.5', changefreq: 'yearly'},
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map(
        (u) =>
          `  <url>\n    <loc>${escapeHtml(u.loc)}</loc>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
      )
      .join('\n')}\n</urlset>\n`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  });

  app.get('/googleb82a8709cc5047f6.html', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send('google-site-verification: googleb82a8709cc5047f6.html');
  });

  app.get('/api/status', (_req, res) => {
    const defaultRepo = detectDefaultRepoTarget();
    const hasEnvPasscode = Boolean(process.env.VAULT_PASSCODE?.trim());
    const hasClaimed = readClaimedPasscode() !== null;
    const hasEnvToken = Boolean(process.env.GITHUB_TOKEN?.trim());

    res.json({
      requiresClaim: !hasEnvPasscode && !hasClaimed,
      oauthConfigured: isOAuthConfigured(),
      callbackUrl: getCallbackUrl(),
      repo: defaultRepo,
      githubTokenConfigured: hasEnvToken,
    });
  });

  // Primary Repo Login (for anyone to log in with their own GitHub repo + token)
  app.post('/api/auth/repo-login', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const repoInput = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';

    if (!token || token.length < 10 || token.length > 300) {
      res.status(400).json({error: 'Please enter a valid GitHub Personal Access Token.'});
      return;
    }

    let parsedRepo: {owner: string; repo: string} | null = null;
    if (repoInput) {
      parsedRepo = parseRepoIdentifier(repoInput);
      if (!parsedRepo) {
        res.status(400).json({
          error: 'Enter your repository as owner/repo or https://github.com/owner/repo.',
        });
        return;
      }
    }

    try {
      const githubUser = await fetchGitHubUser(token);
      let activeRepo: RepoTarget | null = null;
      let repos: RepoTarget[] = [];

      if (parsedRepo) {
        activeRepo = await verifyGitHubRepo(token, parsedRepo.owner, parsedRepo.repo, undefined, 'session');
        repos = [activeRepo];
      } else {
        repos = await fetchWritableRepos(token);
        activeRepo = repos[0] ?? null;
      }

      const sessionToken = createSession('github', token, githubUser, activeRepo);
      res.json({
        sessionToken,
        mode: 'github',
        githubConnected: Boolean(activeRepo),
        githubUser,
        repo: activeRepo,
        repos,
      });
    } catch (err) {
      res.status(401).json({
        error:
          err instanceof Error
            ? err.message
            : 'GitHub rejected this token. Check that it has repository Contents read/write access.',
      });
    }
  });

  // Claim local repo passcode (for host repo ./storage mode)
  app.post('/api/auth/claim-passcode', async (req, res) => {
    if (process.env.VAULT_PASSCODE?.trim() || readClaimedPasscode() !== null) {
      res.status(409).json({error: 'Vault passcode is already set. Enter your passcode to unlock.'});
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 200) {
      res.status(400).json({error: 'Passcode must be between 4 and 200 characters.'});
      return;
    }

    const hashed = hashPasscode(passcode);
    const payload: StoredAuthFile = {
      salt: hashed.salt,
      hash: hashed.hash,
      createdAt: new Date().toISOString(),
    };

    try {
      await fs.promises.writeFile(AUTH_STATE_FILE, JSON.stringify(payload, null, 2), {
        flag: 'wx',
        mode: 0o600,
      });
    } catch {
      res.status(409).json({error: 'Vault passcode was already claimed.'});
      return;
    }

    const envToken = process.env.GITHUB_TOKEN?.trim() || null;
    let repo = detectDefaultRepoTarget();
    let githubUser: GitHubUser | null = null;

    if (envToken && repo) {
      try {
        [githubUser, repo] = await Promise.all([
          fetchGitHubUser(envToken),
          verifyGitHubRepo(envToken, repo.owner, repo.name, repo.branch, repo.source),
        ]);
      } catch {
        // Keep local repo storage usable
      }
    }

    const sessionToken = createSession('local', envToken, githubUser, repo);
    res.json({
      sessionToken,
      mode: 'local',
      githubConnected: Boolean(envToken && repo),
      githubUser,
      repo,
      repos: repo ? [repo] : [],
    });
  });

  app.post('/api/auth/unlock', async (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyPasscode(passcode)) {
      res.status(401).json({error: 'Incorrect vault passcode.'});
      return;
    }

    const envToken = process.env.GITHUB_TOKEN?.trim() || null;
    let repo = detectDefaultRepoTarget();
    let githubUser: GitHubUser | null = null;

    if (envToken && repo) {
      try {
        [githubUser, repo] = await Promise.all([
          fetchGitHubUser(envToken),
          verifyGitHubRepo(envToken, repo.owner, repo.name, repo.branch, repo.source),
        ]);
      } catch {
        // Continue in local repo storage mode
      }
    }

    const sessionToken = createSession('local', envToken, githubUser, repo);
    res.json({
      sessionToken,
      mode: 'local',
      githubConnected: Boolean(envToken && repo),
      githubUser,
      repo,
      repos: repo ? [repo] : [],
    });
  });

  app.post('/api/auth/logout', requireSession, (req: AuthenticatedRequest, res) => {
    if (req.sessionToken) {
      sessions.delete(req.sessionToken);
    }
    res.json({ok: true});
  });

  // Public GitHub OAuth URL (so anyone can sign in with GitHub right from the login screen)
  app.get('/api/auth/github/url', (_req, res) => {
    if (!isOAuthConfigured()) {
      res.status(400).json({error: 'GitHub OAuth is not configured on this server.'});
      return;
    }

    const state = crypto.randomBytes(24).toString('hex');
    oauthStates.set(state, Date.now() + OAUTH_STATE_TTL_MS);

    const params = new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID!.trim(),
      redirect_uri: getCallbackUrl(),
      scope: 'repo',
      state,
    });

    res.json({
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
    });
  });

  const handleOAuthCallback = async (req: Request, res: Response): Promise<void> => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    if (oauthError) {
      res.status(400).send(`
        <!doctype html>
        <html><body style="font-family:sans-serif;padding:32px;color:#09090b;">
          <h2 style="margin-top:0;">GitHub authorization cancelled</h2>
          <p>${escapeHtml(oauthError)}</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'OAUTH_AUTH_ERROR', error: ${JSON.stringify(oauthError)} }, '*');
              window.close();
            }
          </script>
        </body></html>
      `);
      return;
    }

    const stateExpires = oauthStates.get(state);
    oauthStates.delete(state);
    if (!code || !state || !stateExpires || stateExpires <= Date.now()) {
      res.status(400).send(`
        <!doctype html>
        <html><body style="font-family:sans-serif;padding:32px;color:#09090b;">
          <h2 style="margin-top:0;">Invalid or expired OAuth state</h2>
          <p>Please close this window and try signing in again.</p>
        </body></html>
      `);
      return;
    }

    if (!isOAuthConfigured()) {
      res.status(500).send('OAuth is not configured.');
      return;
    }

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: process.env.GITHUB_CLIENT_ID!.trim(),
          client_secret: process.env.GITHUB_CLIENT_SECRET!.trim(),
          code,
          redirect_uri: getCallbackUrl(),
        }),
      });

      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };

      if (!tokenRes.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
      }

      const githubUser = await fetchGitHubUser(tokenData.access_token);
      const exchangeCode = crypto.randomBytes(24).toString('hex');
      pendingExchanges.set(exchangeCode, {
        githubToken: tokenData.access_token,
        githubUser,
        expiresAt: Date.now() + EXCHANGE_TTL_MS,
      });

      res.send(`
        <!doctype html>
        <html>
          <body style="font-family:system-ui,sans-serif;padding:32px;color:#09090b;">
            <p>GitHub connected. Closing this window...</p>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', exchangeCode: ${JSON.stringify(exchangeCode)} }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
          </body>
        </html>
      `);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      res.status(500).send(`
        <!doctype html>
        <html><body style="font-family:sans-serif;padding:32px;color:#09090b;">
          <h2 style="margin-top:0;">Connection failed</h2>
          <p>${escapeHtml(msg)}</p>
        </body></html>
      `);
    }
  };

  app.get(['/auth/callback', '/auth/callback/'], handleOAuthCallback);

  // Finalize OAuth login (either creating a new GitHub session or attaching to a local session)
  app.post('/api/auth/github/exchange', async (req, res) => {
    const exchangeCode = typeof req.body?.exchangeCode === 'string' ? req.body.exchangeCode : '';
    const repoInput = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
    const record = pendingExchanges.get(exchangeCode);
    pendingExchanges.delete(exchangeCode);

    if (!record || record.expiresAt <= Date.now()) {
      res.status(401).json({error: 'Authorization code expired or invalid'});
      return;
    }

    try {
      const authHeader = req.headers.authorization;
      const existingToken = authHeader?.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
      const existingSession = existingToken ? sessions.get(existingToken) : undefined;

      const parsed = repoInput ? parseRepoIdentifier(repoInput) : null;
      let repos = await fetchWritableRepos(record.githubToken);
      let activeRepo: RepoTarget | null = null;

      if (parsed) {
        activeRepo = await verifyGitHubRepo(record.githubToken, parsed.owner, parsed.repo, undefined, 'session');
        if (!repos.some((r) => r.fullName === activeRepo!.fullName)) {
          repos = [activeRepo, ...repos];
        }
      } else if (existingSession?.repo) {
        activeRepo = await verifyGitHubRepo(
          record.githubToken,
          existingSession.repo.owner,
          existingSession.repo.name,
          existingSession.repo.branch,
          existingSession.repo.source,
        ).catch(() => repos[0] ?? null);
      } else {
        activeRepo = repos.find((r) => r.name.toLowerCase().includes('stash') || r.name.toLowerCase().includes('vault')) ?? repos[0] ?? null;
      }

      if (existingSession && existingSession.expiresAt > Date.now()) {
        existingSession.githubToken = record.githubToken;
        existingSession.githubUser = record.githubUser;
        existingSession.repo = activeRepo;

        res.json({
          sessionToken: existingToken,
          mode: existingSession.mode,
          githubConnected: Boolean(activeRepo),
          githubUser: record.githubUser,
          repo: activeRepo,
          repos,
        });
        return;
      }

      const sessionToken = createSession('github', record.githubToken, record.githubUser, activeRepo);
      res.json({
        sessionToken,
        mode: 'github',
        githubConnected: Boolean(activeRepo),
        githubUser: record.githubUser,
        repo: activeRepo,
        repos,
      });
    } catch (err) {
      res.status(400).json({error: err instanceof Error ? err.message : 'GitHub login failed'});
    }
  });

  // Connect GitHub PAT inside an existing local vault session
  app.post('/api/github/connect', requireSession, async (req: AuthenticatedRequest, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const repoInput = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';

    if (!token || token.length < 10 || token.length > 300) {
      res.status(400).json({error: 'Enter a valid GitHub Personal Access Token.'});
      return;
    }

    const parsed = repoInput ? parseRepoIdentifier(repoInput) : null;
    const targetOwner = parsed?.owner || req.session!.repo?.owner;
    const targetName = parsed?.repo || req.session!.repo?.name;

    if (!targetOwner || !targetName) {
      res.status(400).json({
        error: 'Specify your repository (owner/repo or https://github.com/owner/repo).',
      });
      return;
    }

    try {
      const [githubUser, verifiedRepo] = await Promise.all([
        fetchGitHubUser(token),
        verifyGitHubRepo(token, targetOwner, targetName, undefined, 'session'),
      ]);
      req.session!.githubToken = token;
      req.session!.githubUser = githubUser;
      req.session!.repo = verifiedRepo;

      res.json({
        githubConnected: true,
        githubUser,
        repo: verifiedRepo,
        repos: [verifiedRepo],
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'GitHub verification failed.',
      });
    }
  });

  app.get('/api/github/repos', requireSession, async (req: AuthenticatedRequest, res) => {
    if (!req.session!.githubToken) {
      res.status(400).json({error: 'Sign in with GitHub first to list repositories.'});
      return;
    }
    try {
      const repos = await fetchWritableRepos(req.session!.githubToken);
      res.json({repos});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to list repositories'});
    }
  });

  app.post('/api/github/create-repo', requireSession, async (req: AuthenticatedRequest, res) => {
    if (!req.session!.githubToken) {
      res.status(400).json({error: 'Sign in with GitHub first to create a repository.'});
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const isPrivate = req.body?.private !== false;
    if (!isValidSlug(name)) {
      res.status(400).json({error: 'Repository name may only contain letters, numbers, hyphens, underscores, and dots.'});
      return;
    }

    try {
      const ghRes = await githubFetch(req.session!.githubToken, '/user/repos', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          name,
          description: 'Encrypted file storage powered by OctoStash',
          private: isPrivate,
          auto_init: true,
        }),
      });
      const data = (await ghRes.json()) as {
        name?: string;
        full_name?: string;
        private?: boolean;
        default_branch?: string;
        html_url?: string;
        owner?: {login: string};
        message?: string;
      };
      if (!ghRes.ok || !data.name || !data.owner) {
        res.status(ghRes.status).json({error: data.message || 'Could not create repository.'});
        return;
      }
      const created: RepoTarget = {
        owner: data.owner.login,
        name: data.name,
        fullName: data.full_name || `${data.owner.login}/${data.name}`,
        branch: data.default_branch || 'main',
        private: Boolean(data.private),
        htmlUrl: data.html_url || `https://github.com/${data.owner.login}/${data.name}`,
        source: 'session',
      };
      req.session!.repo = created;
      res.status(201).json({repo: created, githubConnected: true});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to create repository'});
    }
  });

  app.post('/api/github/select-repo', requireSession, async (req: AuthenticatedRequest, res) => {
    if (!req.session!.githubToken) {
      res.status(400).json({error: 'Connect GitHub first.'});
      return;
    }
    const parsed = parseRepoIdentifier(req.body?.repo);
    if (!parsed) {
      res.status(400).json({error: 'Enter a valid repository (owner/repo or GitHub URL).'});
      return;
    }
    try {
      const repo = await verifyGitHubRepo(
        req.session!.githubToken,
        parsed.owner,
        parsed.repo,
        undefined,
        'session',
      );
      req.session!.repo = repo;
      res.json({repo, githubConnected: true});
    } catch (err) {
      res.status(404).json({error: err instanceof Error ? err.message : 'Repository not found.'});
    }
  });

  // Push all local_only files in ./storage to the connected GitHub repository (local mode only)
  app.post('/api/github/sync', requireSession, async (req: AuthenticatedRequest, res) => {
    if (req.session!.mode !== 'local') {
      res.json({syncedCount: 0, errors: []});
      return;
    }
    const token = req.session!.githubToken;
    const repo = req.session!.repo;
    if (!token || !repo) {
      res.status(400).json({error: 'Link your GitHub token and target repository first.'});
      return;
    }

    try {
      const localFiles = await walkLocalStorage(STORAGE_DIR);
      let syncedCount = 0;
      const errors: string[] = [];

      for (const item of localFiles) {
        try {
          const full = resolveInsideStorage(item.path);
          const buffer = await fs.promises.readFile(full);
          await uploadBufferToGitHub(token, repo, item.path, buffer, true);
          syncedCount++;
        } catch (err) {
          errors.push(`${item.path}: ${err instanceof Error ? err.message : 'Sync failed'}`);
        }
      }

      res.json({syncedCount, errors});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'GitHub sync failed'});
    }
  });

  // List files (isolated strictly to user's GitHub repo in 'github' mode, or local ./storage in 'local' mode)
  app.get('/api/files', requireSession, async (req: AuthenticatedRequest, res) => {
    try {
      const isLocalMode = req.session!.mode === 'local';
      const token = req.session!.githubToken;
      const repo = req.session!.repo;

      const merged = new Map<
        string,
        {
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
      >();

      if (isLocalMode) {
        const localFiles = await walkLocalStorage(STORAGE_DIR);
        for (const lf of localFiles) {
          const baseName = path.posix.basename(lf.path);
          const dirName = path.posix.dirname(lf.path);
          const encSuffix = getEncryptedSuffix(baseName);
          const isEncrypted = Boolean(encSuffix);
          const displayName = isEncrypted ? baseName.slice(0, -encSuffix.length) : baseName;
          const ext = path.posix.extname(displayName).toLowerCase().replace('.', '');
          merged.set(lf.path, {
            path: lf.path,
            repoPath: `storage/${lf.path}`,
            name: baseName,
            displayName,
            folder: dirName === '.' ? '' : dirName,
            sha: null,
            size: lf.size,
            isEncrypted,
            extension: ext,
            isPdf: ext === 'pdf',
            syncState: 'local_only',
            updatedAt: lf.updatedAt,
            htmlUrl: null,
          });
        }
      }

      let commits: Array<{sha: string; message: string; date: string; author: string; htmlUrl: string}> = [];

      if (token && repo) {
        const [treeRes, commitsRes] = await Promise.all([
          githubFetch(
            token,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/git/trees/${encodeURIComponent(repo.branch)}?recursive=1`,
          ),
          githubFetch(
            token,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/commits?sha=${encodeURIComponent(repo.branch)}&path=storage&per_page=15`,
          ),
        ]);

        if (treeRes.ok) {
          const treeData = (await treeRes.json()) as {
            tree: Array<{path: string; type: string; sha: string; size?: number}>;
          };
          for (const item of treeData.tree) {
            if (item.type !== 'blob' || !item.path.startsWith('storage/')) continue;
            const relPath = item.path.slice('storage/'.length);
            if (!isValidRelativeStoragePath(relPath)) continue;

            const existing = merged.get(relPath);
            const htmlUrl = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/blob/${encodeRepoPath(repo.branch)}/${encodeRepoPath(item.path)}`;

            if (existing) {
              existing.sha = item.sha;
              existing.syncState = 'synced';
              existing.htmlUrl = htmlUrl;
            } else {
              const baseName = path.posix.basename(relPath);
              const dirName = path.posix.dirname(relPath);
              const encSuffix = getEncryptedSuffix(baseName);
              const isEncrypted = Boolean(encSuffix);
              const displayName = isEncrypted ? baseName.slice(0, -encSuffix.length) : baseName;
              const ext = path.posix.extname(displayName).toLowerCase().replace('.', '');
              merged.set(relPath, {
                path: relPath,
                repoPath: item.path,
                name: baseName,
                displayName,
                folder: dirName === '.' ? '' : dirName,
                sha: item.sha,
                size: item.size ?? 0,
                isEncrypted,
                extension: ext,
                isPdf: ext === 'pdf',
                syncState: isLocalMode ? 'remote_only' : 'synced',
                updatedAt: null,
                htmlUrl,
              });
            }
          }
        }

        if (commitsRes.ok) {
          const rawCommits = (await commitsRes.json()) as Array<{
            sha: string;
            html_url: string;
            commit: {message: string; author?: {name?: string; date?: string}};
          }>;
          commits = rawCommits.map((c) => ({
            sha: c.sha,
            message: c.commit.message.split('\n')[0],
            date: c.commit.author?.date || '',
            author: c.commit.author?.name || repo.owner,
            htmlUrl: c.html_url,
          }));
        }
      }

      const files = Array.from(merged.values()).sort((a, b) => {
        if (a.updatedAt && b.updatedAt) {
          return b.updatedAt.localeCompare(a.updatedAt);
        }
        return a.path.localeCompare(b.path);
      });

      res.json({
        files,
        commits,
        githubConnected: Boolean(token && repo),
        repo,
      });
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to list files'});
    }
  });

  app.post(
    '/api/upload',
    requireSession,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({error: 'File exceeds the 25 MB upload limit.'});
            return;
          }
          res.status(400).json({error: err.message});
          return;
        }
        if (err) {
          res.status(400).json({error: 'File upload failed'});
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res: Response) => {
      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({error: 'No non-empty file provided'});
        return;
      }

      const isLocalMode = req.session!.mode === 'local';
      const token = req.session!.githubToken;
      const repo = req.session!.repo;

      if (!isLocalMode && (!token || !repo)) {
        res.status(400).json({error: 'Select or create a GitHub repository first.'});
        return;
      }

      const subfolder = sanitizeSubfolder(req.body?.folder);
      const safeFileName = sanitizeFileName(req.file.originalname);
      let relPath = subfolder ? `${subfolder}/${safeFileName}` : safeFileName;
      const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

      try {
        if (isLocalMode) {
          let resolvedPath = resolveInsideStorage(relPath);
          if (fs.existsSync(resolvedPath)) {
            const suffix = crypto.randomBytes(2).toString('hex');
            const encSuffix = getEncryptedSuffix(safeFileName);
            let nextName: string;
            if (encSuffix) {
              const inner = safeFileName.slice(0, -encSuffix.length);
              const ext = path.posix.extname(inner);
              const stem = ext ? inner.slice(0, -ext.length) : inner;
              nextName = `${stem}-${suffix}${ext}${encSuffix}`;
            } else {
              const ext = path.posix.extname(safeFileName);
              const stem = ext ? safeFileName.slice(0, -ext.length) : safeFileName;
              nextName = `${stem}-${suffix}${ext}`;
            }
            relPath = subfolder ? `${subfolder}/${nextName}` : nextName;
            resolvedPath = resolveInsideStorage(relPath);
          }

          await fs.promises.mkdir(path.dirname(resolvedPath), {recursive: true});
          await fs.promises.writeFile(resolvedPath, req.file.buffer);

          if (token && repo) {
            try {
              const gh = await uploadBufferToGitHub(token, repo, relPath, req.file.buffer);
              res.status(201).json({
                path: relPath,
                repoPath: `storage/${relPath}`,
                size: req.file.buffer.length,
                sha256,
                syncState: 'synced',
                sha: gh.sha,
                commitSha: gh.commitSha,
                commitUrl: gh.commitUrl,
                htmlUrl: gh.htmlUrl,
              });
              return;
            } catch (ghErr) {
              res.status(201).json({
                path: relPath,
                repoPath: `storage/${relPath}`,
                size: req.file.buffer.length,
                sha256,
                syncState: 'local_only',
                syncWarning: ghErr instanceof Error ? ghErr.message : 'GitHub push failed',
              });
              return;
            }
          }

          res.status(201).json({
            path: relPath,
            repoPath: `storage/${relPath}`,
            size: req.file.buffer.length,
            sha256,
            syncState: 'local_only',
          });
          return;
        }

        // Pure GitHub Repo Login mode: avoid clobbering existing file on GitHub
        const checkRes = await githubFetch(
          token!,
          `/repos/${encodeURIComponent(repo!.owner)}/${encodeURIComponent(repo!.name)}/contents/${encodeRepoPath(`storage/${relPath}`)}?ref=${encodeURIComponent(repo!.branch)}`,
        );
        if (checkRes.ok) {
          const suffix = crypto.randomBytes(2).toString('hex');
          const encSuffix = getEncryptedSuffix(safeFileName);
          let nextName: string;
          if (encSuffix) {
            const inner = safeFileName.slice(0, -encSuffix.length);
            const ext = path.posix.extname(inner);
            const stem = ext ? inner.slice(0, -ext.length) : inner;
            nextName = `${stem}-${suffix}${ext}${encSuffix}`;
          } else {
            const ext = path.posix.extname(safeFileName);
            const stem = ext ? safeFileName.slice(0, -ext.length) : safeFileName;
            nextName = `${stem}-${suffix}${ext}`;
          }
          relPath = subfolder ? `${subfolder}/${nextName}` : nextName;
        }

        const gh = await uploadBufferToGitHub(token!, repo!, relPath, req.file.buffer, false);
        res.status(201).json({
          path: relPath,
          repoPath: `storage/${relPath}`,
          size: req.file.buffer.length,
          sha256,
          syncState: 'synced',
          sha: gh.sha,
          commitSha: gh.commitSha,
          commitUrl: gh.commitUrl,
          htmlUrl: gh.htmlUrl,
        });
      } catch (err) {
        res.status(500).json({error: err instanceof Error ? err.message : 'Failed to store file'});
      }
    },
  );

  app.get('/api/files/raw', requireSession, async (req: AuthenticatedRequest, res) => {
    const relPath = req.query.path;
    if (!isValidRelativeStoragePath(relPath)) {
      res.status(400).json({error: 'Invalid file path'});
      return;
    }

    try {
      if (req.session!.mode === 'local') {
        const resolved = resolveInsideStorage(relPath);
        if (fs.existsSync(resolved)) {
          const buffer = await fs.promises.readFile(resolved);
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'no-store');
          res.send(buffer);
          return;
        }
      }

      const token = req.session!.githubToken;
      const repo = req.session!.repo;
      if (token && repo) {
        const remotePath = `storage/${relPath}`;
        const ghRes = await githubFetch(
          token,
          `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(remotePath)}?ref=${encodeURIComponent(repo.branch)}`,
          {headers: {Accept: 'application/vnd.github.raw+json'}},
        );
        if (ghRes.ok) {
          const buffer = Buffer.from(await ghRes.arrayBuffer());
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'no-store');
          res.send(buffer);
          return;
        }
      }

      res.status(404).json({error: 'File not found'});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to read file'});
    }
  });

  app.delete('/api/files', requireSession, async (req: AuthenticatedRequest, res) => {
    const relPath = req.body?.path;
    const sha = typeof req.body?.sha === 'string' ? req.body.sha : '';

    if (!isValidRelativeStoragePath(relPath)) {
      res.status(400).json({error: 'Invalid file path'});
      return;
    }

    try {
      if (req.session!.mode === 'local') {
        const resolved = resolveInsideStorage(relPath);
        if (fs.existsSync(resolved)) {
          await fs.promises.unlink(resolved);
        }
      }

      const token = req.session!.githubToken;
      const repo = req.session!.repo;
      if (token && repo) {
        const remotePath = `storage/${relPath}`;
        let targetSha = /^[a-fA-F0-9]{40}$/.test(sha) ? sha : '';

        if (!targetSha) {
          const checkRes = await githubFetch(
            token,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(remotePath)}?ref=${encodeURIComponent(repo.branch)}`,
          );
          if (checkRes.ok) {
            const meta = (await checkRes.json()) as {sha?: string};
            targetSha = meta.sha || '';
          }
        }

        if (targetSha) {
          await githubFetch(
            token,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(remotePath)}`,
            {
              method: 'DELETE',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({
                message: `Remove ${path.posix.basename(relPath)} from storage/`,
                sha: targetSha,
                branch: repo.branch,
              }),
            },
          );
        }
      }

      res.json({ok: true});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Delete failed'});
    }
  });

  app.patch('/api/files/rename', requireSession, async (req: AuthenticatedRequest, res) => {
    const oldRelPath = req.body?.path;
    const rawNewName = typeof req.body?.newName === 'string' ? req.body.newName.trim() : '';
    const sha = typeof req.body?.sha === 'string' ? req.body.sha : '';

    if (!isValidRelativeStoragePath(oldRelPath) || !rawNewName) {
      res.status(400).json({error: 'Valid file path and new name are required.'});
      return;
    }

    const oldBase = path.posix.basename(oldRelPath);
    const encSuffix = getEncryptedSuffix(oldBase);
    let cleanName = sanitizeFileName(rawNewName);
    if (encSuffix && !cleanName.endsWith(encSuffix)) {
      cleanName = `${cleanName}${encSuffix}`;
    }

    const dir = path.posix.dirname(oldRelPath);
    const newRelPath = dir === '.' ? cleanName : `${dir}/${cleanName}`;

    if (newRelPath === oldRelPath) {
      res.json({ok: true, path: newRelPath, repoPath: `storage/${newRelPath}`});
      return;
    }

    const isLocalMode = req.session!.mode === 'local';

    try {
      let fileBuffer: Buffer | null = null;
      let existsLocally = false;
      const oldResolved = isLocalMode ? resolveInsideStorage(oldRelPath) : '';
      const newResolved = isLocalMode ? resolveInsideStorage(newRelPath) : '';

      if (isLocalMode) {
        if (fs.existsSync(newResolved)) {
          res.status(409).json({error: `A file named "${cleanName}" already exists in this folder.`});
          return;
        }
        existsLocally = fs.existsSync(oldResolved);
        if (existsLocally) {
          fileBuffer = await fs.promises.readFile(oldResolved);
        }
      }

      const token = req.session!.githubToken;
      const repo = req.session!.repo;

      if (!fileBuffer && token && repo) {
        const oldRemotePath = `storage/${oldRelPath}`;
        const ghRes = await githubFetch(
          token,
          `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(oldRemotePath)}?ref=${encodeURIComponent(repo.branch)}`,
          {headers: {Accept: 'application/vnd.github.raw+json'}},
        );
        if (ghRes.ok) {
          fileBuffer = Buffer.from(await ghRes.arrayBuffer());
        }
      }

      if (!fileBuffer) {
        res.status(404).json({error: 'Original file not found.'});
        return;
      }

      if (isLocalMode && existsLocally) {
        await fs.promises.mkdir(path.dirname(newResolved), {recursive: true});
        await fs.promises.rename(oldResolved, newResolved);
      }

      if (token && repo) {
        const newRemoteCheck = await githubFetch(
          token,
          `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(`storage/${newRelPath}`)}?ref=${encodeURIComponent(repo.branch)}`,
        );
        if (newRemoteCheck.ok) {
          if (isLocalMode && existsLocally) {
            await fs.promises.rename(newResolved, oldResolved).catch(() => undefined);
          }
          res.status(409).json({error: `A file named "${cleanName}" already exists on GitHub.`});
          return;
        }

        await uploadBufferToGitHub(token, repo, newRelPath, fileBuffer, false);

        const oldRemotePath = `storage/${oldRelPath}`;
        let targetSha = /^[a-fA-F0-9]{40}$/.test(sha) ? sha : '';
        if (!targetSha) {
          const checkOld = await githubFetch(
            token,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(oldRemotePath)}?ref=${encodeURIComponent(repo.branch)}`,
          );
          if (checkOld.ok) {
            const meta = (await checkOld.json()) as {sha?: string};
            targetSha = meta.sha || '';
          }
        }
        if (targetSha) {
          await githubFetch(
            token,
            `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/contents/${encodeRepoPath(oldRemotePath)}`,
            {
              method: 'DELETE',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({
                message: `Rename ${oldBase} to ${cleanName} in storage/`,
                sha: targetSha,
                branch: repo.branch,
              }),
            },
          );
        }
      }

      res.json({ok: true, path: newRelPath, repoPath: `storage/${newRelPath}`});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Rename failed'});
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  const spaPageRoutes = [
    '/',
    '/faq',
    '/faq/',
    '/howitworks',
    '/howitworks/',
    '/how-it-works',
    '/how-it-works/',
    '/privacypolicy',
    '/privacypolicy/',
    '/privacy-policy',
    '/privacy-policy/',
  ];

  const injectSeoIntoHtml = (html: string, req: Request): string => {
    const route = normalizeSeoRoute(req.path);
    const meta = ROUTE_SEO[route];
    const baseUrl = getBaseUrl(req);
    const canonicalUrl = `${baseUrl}${route === '/' ? '/' : route}`;
    const ogImageUrl = `${baseUrl}${OG_IMAGE_PATH}`;
    const safeTitle = escapeHtml(meta.title);
    const safeDesc = escapeHtml(meta.description);
    const safeCanonical = escapeHtml(canonicalUrl);
    const safeOgImage = escapeHtml(ogImageUrl);
    const jsonLdString = JSON.stringify(meta.jsonLd(canonicalUrl, ogImageUrl)).replace(
      /</g,
      '\\u003c',
    );

    let out = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
      .replace(
        /<meta\s+name="description"[\s\S]*?\/>/i,
        `<meta name="description" content="${safeDesc}" />`,
      )
      .replace(
        /<meta\s+property="og:title"[\s\S]*?\/>/i,
        `<meta property="og:title" content="${safeTitle}" />`,
      )
      .replace(
        /<meta\s+property="og:description"[\s\S]*?\/>/i,
        `<meta property="og:description" content="${safeDesc}" />`,
      )
      .replace(
        /<meta\s+property="og:image"[\s\S]*?\/>/i,
        `<meta property="og:image" content="${safeOgImage}" />`,
      )
      .replace(
        /<meta\s+name="twitter:title"[\s\S]*?\/>/i,
        `<meta name="twitter:title" content="${safeTitle}" />`,
      )
      .replace(
        /<meta\s+name="twitter:description"[\s\S]*?\/>/i,
        `<meta name="twitter:description" content="${safeDesc}" />`,
      )
      .replace(
        /<meta\s+name="twitter:image"[\s\S]*?\/>/i,
        `<meta name="twitter:image" content="${safeOgImage}" />`,
      )
      .replace(
        /<script id="octostash-jsonld" type="application\/ld\+json">[\s\S]*?<\/script>/i,
        `<script id="octostash-jsonld" type="application/ld+json">${jsonLdString}</script>`,
      );

    if (!/<link\s+rel="canonical"/i.test(out)) {
      out = out.replace(
        /<\/head>/i,
        `  <link rel="canonical" href="${safeCanonical}" />\n    <meta property="og:url" content="${safeCanonical}" />\n  </head>`,
      );
    }
    return out;
  };

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });

    app.get(spaPageRoutes, async (req, res, next) => {
      try {
        const rawHtml = await fs.promises.readFile(path.resolve(__dirname, 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        const html = injectSeoIntoHtml(transformed, req);
        res.status(200).set({'Content-Type': 'text/html; charset=utf-8'}).send(html);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    const sendProdHtml = async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawHtml = await fs.promises.readFile(path.join(distDir, 'index.html'), 'utf-8');
        const html = injectSeoIntoHtml(rawHtml, req);
        res.status(200).set({'Content-Type': 'text/html; charset=utf-8'}).send(html);
      } catch (err) {
        next(err);
      }
    };
    app.get(spaPageRoutes, sendProdHtml);
    app.use(express.static(distDir));
    app.get('*', sendProdHtml);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OctoStash server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
