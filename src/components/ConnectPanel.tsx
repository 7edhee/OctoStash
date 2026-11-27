import {useState} from 'react';
import {ArrowRight, ExternalLink, Eye, EyeOff, FolderGit2, KeyRound, Lock} from 'lucide-react';

export interface EnvVaultStatus {
  configured: boolean;
  repoFullName: string | null;
  requiresClaim: boolean;
}

interface ConnectPanelProps {
  oauthConfigured: boolean;
  callbackUrl: string;
  envVault: EnvVaultStatus;
  isConnecting: boolean;
  error: string | null;
  onConnectOAuth: () => void;
  onConnectPat: (token: string, repoInput?: string) => Promise<void>;
  onUnlockEnvVault: (passcode: string, isClaim: boolean) => Promise<void>;
}

export function ConnectPanel({
  oauthConfigured,
  callbackUrl,
  envVault,
  isConnecting,
  error,
  onConnectOAuth,
  onConnectPat,
  onUnlockEnvVault,
}: ConnectPanelProps) {
  const [mode, setMode] = useState<'pat' | 'oauth'>(oauthConfigured ? 'oauth' : 'pat');
  const [repoInput, setRepoInput] = useState('');
  const [patInput, setPatInput] = useState('');
  const [showPat, setShowPat] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');

  const handlePatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim()) return;
    await onConnectPat(patInput.trim(), repoInput.trim() || undefined);
  };

  const handleEnvUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    await onUnlockEnvVault(passcodeInput.trim(), envVault.requiresClaim);
  };

  if (envVault.configured) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-6 sm:p-8">
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-zinc-200">
          <div>
            <h2 className="text-lg font-semibold text-zinc-950 tracking-tight">
              {envVault.requiresClaim ? 'Set Vault Passcode' : 'Unlock Storage Vault'}
            </h2>
            <p className="text-xs font-mono text-zinc-500 mt-1">
              Target repository · {envVault.repoFullName}
            </p>
          </div>
          <Lock className="w-5 h-5 text-zinc-400 shrink-0" aria-hidden="true" />
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleEnvUnlockSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="vault-passcode" className="block text-xs font-medium text-zinc-700 mb-1.5">
              {envVault.requiresClaim ? 'Create an access passcode (min 4 characters)' : 'Vault Passcode'}
            </label>
            <input
              id="vault-passcode"
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={envVault.requiresClaim ? 'Choose a passcode to protect your repo' : 'Enter vault passcode'}
              autoFocus
              required
              minLength={4}
              className="w-full h-10 px-3 rounded-lg border border-zinc-200 bg-zinc-50 text-sm text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900 transition-colors"
            />
            {envVault.requiresClaim && (
              <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
                This one-time passcode protects uploads to <span className="font-mono text-zinc-700">{envVault.repoFullName}</span>. You can also set <span className="font-mono text-zinc-700">VAULT_PASSCODE</span> in Settings &rarr; Secrets.
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isConnecting || passcodeInput.trim().length < 4}
            className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isConnecting
              ? 'Verifying repository...'
              : envVault.requiresClaim
                ? 'Claim Passcode & Open Vault'
                : 'Unlock Repository'}
            {!isConnecting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="bg-white border border-zinc-200 rounded-xl p-6 sm:p-8">
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-zinc-200">
        <div>
          <h2 className="text-lg font-semibold text-zinc-950 tracking-tight">
            Connect Your GitHub Repo
          </h2>
          <p className="text-sm text-zinc-500 mt-1">
            Point GitVault directly at your repository to store files and PDFs automatically.
          </p>
        </div>
        <Lock className="w-5 h-5 text-zinc-400 shrink-0" aria-hidden="true" />
      </div>

      <div className="mt-5 flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
        <button
          type="button"
          onClick={() => setMode('pat')}
          className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            mode === 'pat'
              ? 'bg-white text-zinc-950 shadow-sm'
              : 'text-zinc-600 hover:text-zinc-950'
          }`}
        >
          Repo + Token
        </button>
        <button
          type="button"
          onClick={() => setMode('oauth')}
          className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            mode === 'oauth'
              ? 'bg-white text-zinc-950 shadow-sm'
              : 'text-zinc-600 hover:text-zinc-950'
          }`}
        >
          GitHub OAuth
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed"
        >
          {error}
        </div>
      )}

      {mode === 'pat' ? (
        <form onSubmit={handlePatSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="github-repo" className="block text-xs font-medium text-zinc-700 mb-1.5">
              Your GitHub Repository
            </label>
            <div className="relative">
              <FolderGit2
                className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="github-repo"
                type="text"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="owner/repo or https://github.com/owner/repo"
                autoComplete="off"
                spellCheck={false}
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-zinc-200 bg-zinc-50 text-sm font-mono text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900 transition-colors"
              />
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Leave blank to browse and pick from your repositories after connecting.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="github-pat" className="text-xs font-medium text-zinc-700">
                GitHub Personal Access Token
              </label>
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 underline underline-offset-2 whitespace-nowrap shrink-0"
              >
                Create token
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
            <div className="relative">
              <KeyRound
                className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="github-pat"
                type={showPat ? 'text' : 'password'}
                value={patInput}
                onChange={(e) => setPatInput(e.target.value)}
                placeholder="github_pat_... or ghp_..."
                autoComplete="off"
                spellCheck={false}
                required
                className="w-full h-10 pl-9 pr-10 rounded-lg border border-zinc-200 bg-zinc-50 text-sm font-mono text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPat((prev) => !prev)}
                aria-label={showPat ? 'Hide token' : 'Show token'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                {showPat ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
              Grant <span className="font-medium text-zinc-700">Contents: Read and write</span> on that repository. To bind this repo permanently, set <span className="font-mono text-zinc-700">GITHUB_TOKEN</span>, <span className="font-mono text-zinc-700">GITHUB_REPO</span>, and <span className="font-mono text-zinc-700">VAULT_PASSCODE</span> in Secrets.
            </p>
          </div>

          <button
            type="submit"
            disabled={isConnecting || !patInput.trim()}
            className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isConnecting ? 'Verifying with GitHub...' : 'Open Repository Storage'}
            {!isConnecting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </form>
      ) : (
        <div className="mt-5 space-y-4">
          {oauthConfigured ? (
            <>
              <p className="text-xs text-zinc-600 leading-relaxed">
                Authorize GitVault in a GitHub popup to access your repository and commit files automatically.
              </p>
              <button
                type="button"
                onClick={onConnectOAuth}
                disabled={isConnecting}
                className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isConnecting ? 'Waiting for GitHub...' : 'Continue with GitHub'}
                {!isConnecting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
              </button>
            </>
          ) : (
            <div className="space-y-3 text-xs text-zinc-600 leading-relaxed">
              <p className="text-zinc-900 font-medium">
                OAuth App credentials are not configured yet.
              </p>
              <p>
                To enable one-click GitHub OAuth, register an OAuth App in GitHub Developer Settings with callback URL:
              </p>
              <div className="p-2.5 rounded-lg bg-zinc-50 border border-zinc-200 font-mono text-[11px] text-zinc-800 break-all">
                {callbackUrl}
              </div>
              <p>
                Then set <span className="font-mono text-zinc-800">GITHUB_CLIENT_ID</span> and{' '}
                <span className="font-mono text-zinc-800">GITHUB_CLIENT_SECRET</span> in Secrets, or switch to the{' '}
                <button
                  type="button"
                  onClick={() => setMode('pat')}
                  className="text-zinc-950 font-medium underline underline-offset-2 cursor-pointer"
                >
                  Repo + Token
                </button>{' '}
                tab to connect immediately.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
