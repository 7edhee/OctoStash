import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type {NextFunction, Request, Response} from 'express';
import multer from 'multer';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EXCHANGE_TTL_MS = 60 * 1000; // 60 seconds
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB (GitHub Contents API limit)

interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

interface RepoInfo {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  updatedAt: string;
  htmlUrl: string;
}

interface SessionRecord {
  githubToken: string;
  user: GitHubUser;
  createdAt: number;
  expiresAt: number;
  authMethod: 'oauth' | 'pat' | 'env';
  lockedRepo: RepoInfo | null;
}

interface PendingExchange {
  sessionToken: string;
  expiresAt: number;
}

interface AuthenticatedRequest extends Request {
  session?: SessionRecord;
  sessionToken?: string;
}

const sessions = new Map<string, SessionRecord>();
const oauthStates = new Map<string, number>();
const pendingExchanges = new Map<string, PendingExchange>();

// Server-side scrypt hash for first-run passcode claim when VAULT_PASSCODE env var is unset
let claimedPasscodeHash: {salt: string; hash: string} | null = null;

// Periodic cleanup of expired in-memory tokens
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

function isValidRepoPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) {
    return false;
  }
  if (value.startsWith('/') || value.endsWith('/') || value.includes('\\') || value.includes('\0')) {
    return false;
  }
  const segments = value.split('/');
  return segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

function parseRepoIdentifier(raw: unknown): {owner: string; repo: string} | null {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;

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

function getEnvVaultConfig(): {
  configured: boolean;
  githubToken: string;
  owner: string;
  repo: string;
  branchOverride: string;
} {
  const githubToken = process.env.GITHUB_TOKEN?.trim() || '';
  const parsed = parseRepoIdentifier(process.env.GITHUB_REPO || '');
  const branchRaw = process.env.GITHUB_BRANCH?.trim() || '';
  const branchOverride = isValidBranch(branchRaw) ? branchRaw : '';

  if (githubToken && parsed) {
    return {
      configured: true,
      githubToken,
      owner: parsed.owner,
      repo: parsed.repo,
      branchOverride,
    };
  }
  return {
    configured: false,
    githubToken: '',
    owner: '',
    repo: '',
    branchOverride: '',
  };
}

function hashPasscode(passcode: string, saltHex?: string): {salt: string; hash: string} {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64);
  return {salt, hash: derived.toString('hex')};
}

function verifyPasscodeAgainstEnvOrClaimed(passcode: string): boolean {
  const envPasscode = process.env.VAULT_PASSCODE?.trim();
  if (envPasscode) {
    const a = crypto.createHash('sha256').update(passcode).digest();
    const b = crypto.createHash('sha256').update(envPasscode).digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (!claimedPasscodeHash) {
    return false;
  }
  const check = hashPasscode(passcode, claimedPasscodeHash.salt);
  const a = Buffer.from(check.hash, 'hex');
  const b = Buffer.from(claimedPasscodeHash.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sanitizeVaultFolder(folder: unknown): string {
  if (typeof folder !== 'string' || !folder.trim()) {
    return 'vault';
  }
  const cleanSegments = folder
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..' && /^[a-zA-Z0-9._-]{1,64}$/.test(s));

  return cleanSegments.length > 0 ? cleanSegments.join('/') : 'vault';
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

async function githubFetch(githubToken: string, apiPath: string, init: RequestInit = {}): Promise<globalThis.Response> {
  const url = `https://api.github.com${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${githubToken}`);
  headers.set('Accept', headers.get('Accept') || 'application/vnd.github+json');
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  headers.set('User-Agent', 'GitVault-Storage');

  return fetch(url, {
    ...init,
    headers,
  });
}

async function fetchGitHubUser(githubToken: string): Promise<GitHubUser> {
  const res = await githubFetch(githubToken, '/user');
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub authentication failed (${res.status}): ${errText}`);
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

async function fetchSingleRepo(
  githubToken: string,
  owner: string,
  repo: string,
  branchOverride?: string,
): Promise<RepoInfo> {
  const res = await githubFetch(
    githubToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {message?: string};
    throw new Error(data.message || `Repository ${owner}/${repo} is not accessible with this token.`);
  }
  const r = (await res.json()) as {
    id: number;
    name: string;
    full_name: string;
    private: boolean;
    default_branch: string;
    updated_at: string;
    html_url: string;
    owner: {login: string};
    permissions?: {push?: boolean};
  };
  if (r.permissions?.push === false) {
    throw new Error(`Token does not have write permission to ${r.full_name}.`);
  }
  return {
    id: r.id,
    name: r.name,
    fullName: r.full_name,
    owner: r.owner.login,
    private: r.private,
    defaultBranch: branchOverride || r.default_branch || 'main',
    updatedAt: r.updated_at,
    htmlUrl: r.html_url,
  };
}

function createSession(
  githubToken: string,
  user: GitHubUser,
  authMethod: 'oauth' | 'pat' | 'env',
  lockedRepo: RepoInfo | null = null,
): string {
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(sessionToken, {
    githubToken,
    user,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    authMethod,
    lockedRepo,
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

  app.get('/api/auth/github/status', (_req, res) => {
    const envVault = getEnvVaultConfig();
    const hasEnvPasscode = Boolean(process.env.VAULT_PASSCODE?.trim());
    res.json({
      oauthConfigured: isOAuthConfigured(),
      callbackUrl: getCallbackUrl(),
      envVault: {
        configured: envVault.configured,
        repoFullName: envVault.configured ? `${envVault.owner}/${envVault.repo}` : null,
        requiresClaim: envVault.configured && !hasEnvPasscode && claimedPasscodeHash === null,
      },
    });
  });

  // Claim first-run vault passcode when GITHUB_TOKEN + GITHUB_REPO are configured without VAULT_PASSCODE
  app.post('/api/auth/claim-passcode', async (req, res) => {
    const envVault = getEnvVaultConfig();
    if (!envVault.configured) {
      res.status(400).json({error: 'Dedicated repository secrets are not configured on the server.'});
      return;
    }
    if (process.env.VAULT_PASSCODE?.trim() || claimedPasscodeHash !== null) {
      res.status(409).json({error: 'Vault passcode has already been set. Use unlock instead.'});
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 200) {
      res.status(400).json({error: 'Passcode must be between 4 and 200 characters.'});
      return;
    }

    try {
      const [user, repoInfo] = await Promise.all([
        fetchGitHubUser(envVault.githubToken),
        fetchSingleRepo(envVault.githubToken, envVault.owner, envVault.repo, envVault.branchOverride),
      ]);
      claimedPasscodeHash = hashPasscode(passcode);
      const sessionToken = createSession(envVault.githubToken, user, 'env', repoInfo);
      res.json({
        sessionToken,
        user,
        authMethod: 'env',
        lockedRepo: repoInfo,
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Could not verify configured GitHub repository.',
      });
    }
  });

  // Unlock env-configured repository vault
  app.post('/api/auth/unlock', async (req, res) => {
    const envVault = getEnvVaultConfig();
    if (!envVault.configured) {
      res.status(400).json({error: 'Dedicated repository secrets are not configured on the server.'});
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !verifyPasscodeAgainstEnvOrClaimed(passcode)) {
      res.status(401).json({error: 'Incorrect vault passcode.'});
      return;
    }

    try {
      const [user, repoInfo] = await Promise.all([
        fetchGitHubUser(envVault.githubToken),
        fetchSingleRepo(envVault.githubToken, envVault.owner, envVault.repo, envVault.branchOverride),
      ]);
      const sessionToken = createSession(envVault.githubToken, user, 'env', repoInfo);
      res.json({
        sessionToken,
        user,
        authMethod: 'env',
        lockedRepo: repoInfo,
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Could not connect to configured GitHub repository.',
      });
    }
  });

  app.get('/api/auth/github/url', (_req, res) => {
    if (!isOAuthConfigured()) {
      res.status(400).json({
        error: 'GitHub OAuth is not configured on this server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or connect with a Personal Access Token.',
      });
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
          <p>Please close this window and try connecting again.</p>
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

      const user = await fetchGitHubUser(tokenData.access_token);
      const sessionToken = createSession(tokenData.access_token, user, 'oauth');
      const exchangeCode = crypto.randomBytes(24).toString('hex');
      pendingExchanges.set(exchangeCode, {
        sessionToken,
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

  app.post('/api/auth/exchange', (req, res) => {
    const exchangeCode = typeof req.body?.exchangeCode === 'string' ? req.body.exchangeCode : '';
    const record = pendingExchanges.get(exchangeCode);
    pendingExchanges.delete(exchangeCode);

    if (!record || record.expiresAt <= Date.now()) {
      res.status(401).json({error: 'Authorization code expired or invalid'});
      return;
    }

    const session = sessions.get(record.sessionToken);
    if (!session) {
      res.status(401).json({error: 'Session not found'});
      return;
    }

    res.json({
      sessionToken: record.sessionToken,
      user: session.user,
      authMethod: session.authMethod,
      lockedRepo: session.lockedRepo,
    });
  });

  app.post('/api/auth/pat', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const repoInput = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
    const branchInput = typeof req.body?.branch === 'string' ? req.body.branch.trim() : '';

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

    const branchOverride = branchInput && isValidBranch(branchInput) ? branchInput : undefined;

    try {
      const user = await fetchGitHubUser(token);
      let lockedRepo: RepoInfo | null = null;
      if (parsedRepo) {
        lockedRepo = await fetchSingleRepo(token, parsedRepo.owner, parsedRepo.repo, branchOverride);
      }
      const sessionToken = createSession(token, user, 'pat', lockedRepo);
      res.json({
        sessionToken,
        user,
        authMethod: 'pat',
        lockedRepo,
      });
    } catch (err) {
      res.status(401).json({
        error:
          err instanceof Error
            ? err.message
            : 'GitHub rejected this token. Verify that it is active and has repository Contents read/write access.',
      });
    }
  });

  app.get('/api/auth/me', requireSession, (req: AuthenticatedRequest, res) => {
    res.json({
      user: req.session!.user,
      authMethod: req.session!.authMethod,
      lockedRepo: req.session!.lockedRepo,
    });
  });

  app.post('/api/auth/logout', requireSession, (req: AuthenticatedRequest, res) => {
    if (req.sessionToken) {
      sessions.delete(req.sessionToken);
    }
    res.json({ok: true});
  });

  app.get('/api/repos', requireSession, async (req: AuthenticatedRequest, res) => {
    if (req.session!.lockedRepo) {
      res.json({repos: [req.session!.lockedRepo]});
      return;
    }
    try {
      const ghRes = await githubFetch(
        req.session!.githubToken,
        '/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator',
      );
      if (!ghRes.ok) {
        const text = await ghRes.text();
        res.status(ghRes.status).json({error: `Could not load repositories: ${text}`});
        return;
      }
      const repos = (await ghRes.json()) as Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        default_branch: string;
        updated_at: string;
        html_url: string;
        owner: {login: string};
        permissions?: {push?: boolean};
      }>;

      const writable = repos
        .filter((r) => r.permissions?.push !== false)
        .map((r) => ({
          id: r.id,
          name: r.name,
          fullName: r.full_name,
          owner: r.owner.login,
          private: r.private,
          defaultBranch: r.default_branch || 'main',
          updatedAt: r.updated_at,
          htmlUrl: r.html_url,
        }));

      res.json({repos: writable});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to list repositories'});
    }
  });

  app.post('/api/repos/resolve', requireSession, async (req: AuthenticatedRequest, res) => {
    if (req.session!.lockedRepo) {
      res.status(403).json({error: 'This session is locked to a dedicated storage repository.'});
      return;
    }
    const parsed = parseRepoIdentifier(req.body?.repo);
    if (!parsed) {
      res.status(400).json({error: 'Enter a valid repository (owner/repo or https://github.com/owner/repo).'});
      return;
    }
    try {
      const repoInfo = await fetchSingleRepo(req.session!.githubToken, parsed.owner, parsed.repo);
      res.json({repo: repoInfo});
    } catch (err) {
      res.status(404).json({error: err instanceof Error ? err.message : 'Repository not found.'});
    }
  });

  app.post('/api/repos/create', requireSession, async (req: AuthenticatedRequest, res) => {
    if (req.session!.lockedRepo) {
      res.status(403).json({error: 'This session is locked to a dedicated storage repository.'});
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 200) : 'Secure file & PDF storage managed by GitVault';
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
          description,
          private: isPrivate,
          auto_init: true,
        }),
      });

      const data = (await ghRes.json()) as {
        id?: number;
        name?: string;
        full_name?: string;
        private?: boolean;
        default_branch?: string;
        updated_at?: string;
        html_url?: string;
        owner?: {login: string};
        message?: string;
      };

      if (!ghRes.ok || !data.name || !data.owner) {
        res.status(ghRes.status).json({error: data.message || 'Could not create repository'});
        return;
      }

      res.status(201).json({
        repo: {
          id: data.id,
          name: data.name,
          fullName: data.full_name,
          owner: data.owner.login,
          private: Boolean(data.private),
          defaultBranch: data.default_branch || 'main',
          updatedAt: data.updated_at || new Date().toISOString(),
          htmlUrl: data.html_url,
        },
      });
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to create repository'});
    }
  });

  function resolveAuthorizedRepoParams(
    session: SessionRecord,
    owner: unknown,
    repo: unknown,
    branch: unknown,
  ): {owner: string; repo: string; branch: string} | null {
    if (session.lockedRepo) {
      return {
        owner: session.lockedRepo.owner,
        repo: session.lockedRepo.name,
        branch: session.lockedRepo.defaultBranch,
      };
    }
    if (!isValidSlug(owner) || !isValidSlug(repo) || !isValidBranch(branch)) {
      return null;
    }
    return {owner, repo, branch};
  }

  app.get('/api/files', requireSession, async (req: AuthenticatedRequest, res) => {
    const resolved = resolveAuthorizedRepoParams(
      req.session!,
      req.query.owner,
      req.query.repo,
      req.query.branch,
    );
    if (!resolved) {
      res.status(400).json({error: 'Invalid repository or branch parameter'});
      return;
    }
    const {owner, repo, branch} = resolved;

    try {
      const [treeRes, commitsRes] = await Promise.all([
        githubFetch(
          req.session!.githubToken,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
        ),
        githubFetch(
          req.session!.githubToken,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=10`,
        ),
      ]);

      if (treeRes.status === 404 || treeRes.status === 409) {
        res.json({files: [], commits: [], isEmptyRepo: true});
        return;
      }

      if (!treeRes.ok) {
        const text = await treeRes.text();
        res.status(treeRes.status).json({error: `Failed to read repository tree: ${text}`});
        return;
      }

      const treeData = (await treeRes.json()) as {
        truncated?: boolean;
        tree: Array<{
          path: string;
          type: 'blob' | 'tree' | 'commit';
          sha: string;
          size?: number;
        }>;
      };

      const files = treeData.tree
        .filter((item) => item.type === 'blob')
        .map((item) => {
          const baseName = path.posix.basename(item.path);
          const dirName = path.posix.dirname(item.path);
          const isEncrypted = baseName.endsWith('.gitvault');
          const displayName = isEncrypted ? baseName.slice(0, -'.gitvault'.length) : baseName;
          const ext = path.posix.extname(displayName).toLowerCase().replace('.', '');
          return {
            path: item.path,
            name: baseName,
            displayName,
            folder: dirName === '.' ? '' : dirName,
            sha: item.sha,
            size: item.size ?? 0,
            isEncrypted,
            extension: ext,
            isPdf: ext === 'pdf',
            htmlUrl: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeRepoPath(branch)}/${encodeRepoPath(item.path)}`,
          };
        })
        .sort((a, b) => {
          const aVault = a.path.startsWith('vault/') ? 0 : 1;
          const bVault = b.path.startsWith('vault/') ? 0 : 1;
          if (aVault !== bVault) return aVault - bVault;
          return a.path.localeCompare(b.path);
        });

      let commits: Array<{sha: string; message: string; date: string; author: string; htmlUrl: string}> = [];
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
          author: c.commit.author?.name || owner,
          htmlUrl: c.html_url,
        }));
      }

      res.json({
        files,
        commits,
        truncated: Boolean(treeData.truncated),
        isEmptyRepo: false,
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
            res.status(413).json({error: 'File exceeds the 25 MB GitHub storage upload limit.'});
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
      const resolved = resolveAuthorizedRepoParams(
        req.session!,
        req.body?.owner,
        req.body?.repo,
        req.body?.branch,
      );
      if (!resolved) {
        res.status(400).json({error: 'Invalid repository or branch parameter'});
        return;
      }
      const {owner, repo, branch} = resolved;

      const overwrite = req.body?.overwrite === 'true';
      const folder = sanitizeVaultFolder(req.body?.folder);

      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({error: 'No non-empty file provided'});
        return;
      }

      const safeFileName = sanitizeFileName(req.file.originalname);
      let targetPath = `${folder}/${safeFileName}`;
      let existingSha: string | undefined;

      try {
        const checkRes = await githubFetch(
          req.session!.githubToken,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(targetPath)}?ref=${encodeURIComponent(branch)}`,
        );

        if (checkRes.ok) {
          const existing = (await checkRes.json()) as {sha?: string};
          if (overwrite && existing.sha) {
            existingSha = existing.sha;
          } else {
            const suffix = crypto.randomBytes(2).toString('hex');
            if (safeFileName.endsWith('.gitvault')) {
              const inner = safeFileName.slice(0, -'.gitvault'.length);
              const ext = path.posix.extname(inner);
              const stem = ext ? inner.slice(0, -ext.length) : inner;
              targetPath = `${folder}/${stem}-${suffix}${ext}.gitvault`;
            } else {
              const ext = path.posix.extname(safeFileName);
              const stem = ext ? safeFileName.slice(0, -ext.length) : safeFileName;
              targetPath = `${folder}/${stem}-${suffix}${ext}`;
            }
          }
        }

        const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
        const contentBase64 = req.file.buffer.toString('base64');
        const commitMessage = `Store ${path.posix.basename(targetPath)} via GitVault`;

        const putRes = await githubFetch(
          req.session!.githubToken,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(targetPath)}`,
          {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              message: commitMessage,
              content: contentBase64,
              branch,
              ...(existingSha ? {sha: existingSha} : {}),
            }),
          },
        );

        const putData = (await putRes.json()) as {
          content?: {path: string; sha: string; size: number; html_url: string};
          commit?: {sha: string; html_url: string};
          message?: string;
        };

        if (!putRes.ok || !putData.content) {
          res.status(putRes.status).json({error: putData.message || 'GitHub upload failed'});
          return;
        }

        res.status(201).json({
          path: putData.content.path,
          sha: putData.content.sha,
          size: putData.content.size,
          htmlUrl: putData.content.html_url,
          commitSha: putData.commit?.sha || '',
          commitUrl: putData.commit?.html_url || '',
          sha256,
        });
      } catch (err) {
        res.status(500).json({error: err instanceof Error ? err.message : 'Upload to GitHub failed'});
      }
    },
  );

  app.get('/api/files/raw', requireSession, async (req: AuthenticatedRequest, res) => {
    const resolved = resolveAuthorizedRepoParams(
      req.session!,
      req.query.owner,
      req.query.repo,
      req.query.branch,
    );
    const filePath = req.query.path;

    if (!resolved || !isValidRepoPath(filePath)) {
      res.status(400).json({error: 'Invalid file request parameters'});
      return;
    }
    const {owner, repo, branch} = resolved;

    try {
      const ghRes = await githubFetch(
        req.session!.githubToken,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(filePath)}?ref=${encodeURIComponent(branch)}`,
        {
          headers: {
            Accept: 'application/vnd.github.raw+json',
          },
        },
      );

      if (!ghRes.ok) {
        res.status(ghRes.status).json({error: 'Failed to retrieve file from GitHub'});
        return;
      }

      const arrayBuffer = await ghRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Failed to fetch file bytes'});
    }
  });

  app.delete('/api/files', requireSession, async (req: AuthenticatedRequest, res) => {
    const resolved = resolveAuthorizedRepoParams(
      req.session!,
      req.body?.owner,
      req.body?.repo,
      req.body?.branch,
    );
    const filePath = req.body?.path;
    const sha = req.body?.sha;

    if (
      !resolved ||
      !isValidRepoPath(filePath) ||
      typeof sha !== 'string' ||
      !/^[a-fA-F0-9]{40}$/.test(sha)
    ) {
      res.status(400).json({error: 'Invalid delete parameters'});
      return;
    }
    const {owner, repo, branch} = resolved;

    try {
      const ghRes = await githubFetch(
        req.session!.githubToken,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeRepoPath(filePath)}`,
        {
          method: 'DELETE',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            message: `Remove ${path.posix.basename(filePath)} via GitVault`,
            sha,
            branch,
          }),
        },
      );

      if (!ghRes.ok) {
        const data = (await ghRes.json().catch(() => ({}))) as {message?: string};
        res.status(ghRes.status).json({error: data.message || 'Could not delete file from GitHub'});
        return;
      }

      res.json({ok: true});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Delete failed'});
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GitVault server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
