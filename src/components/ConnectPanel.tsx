import {useState} from 'react';
import {
  ArrowRight,
  ExternalLink,
  Eye,
  EyeOff,
  FolderGit2,
  KeyRound,
  Lock,
} from 'lucide-react';
import type {VaultStatus} from '../types/vault';

interface ConnectPanelProps {
  status: VaultStatus;
  isSubmitting: boolean;
  error: string | null;
  onRepoLogin: (token: string, repoInput?: string) => Promise<void>;
  onOAuthLogin: () => void;
  onLocalUnlock: (passcode: string, isClaim: boolean) => Promise<void>;
}

export function ConnectPanel({
  status,
  isSubmitting,
  error,
  onRepoLogin,
  onOAuthLogin,
  onLocalUnlock,
}: ConnectPanelProps) {
  const [tab, setTab] = useState<'repo' | 'oauth' | 'local'>(
    status.oauthConfigured ? 'oauth' : 'repo',
  );
  const [repoInput, setRepoInput] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [passcode, setPasscode] = useState('');

  const handleRepoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    await onRepoLogin(tokenInput.trim(), repoInput.trim() || undefined);
  };

  const handleLocalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode.trim().length < 4) return;
    await onLocalUnlock(passcode.trim(), status.requiresClaim);
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-xl p-6 sm:p-8">
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-zinc-200">
        <div>
          <h2 className="text-lg font-semibold text-zinc-950 tracking-tight">
            Repo Login
          </h2>
          <p className="text-sm text-zinc-500 mt-1">
            Connect any GitHub repository to use as your personal file storage.
          </p>
        </div>
        <Lock className="w-5 h-5 text-zinc-400 shrink-0" aria-hidden="true" />
      </div>

      <div className="mt-5 flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
        <button
          type="button"
          onClick={() => setTab('repo')}
          className={`flex-1 py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'repo'
              ? 'bg-white text-zinc-950 shadow-sm'
              : 'text-zinc-600 hover:text-zinc-950'
          }`}
        >
          Repo + Token
        </button>
        <button
          type="button"
          onClick={() => setTab('oauth')}
          className={`flex-1 py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'oauth'
              ? 'bg-white text-zinc-950 shadow-sm'
              : 'text-zinc-600 hover:text-zinc-950'
          }`}
        >
          GitHub OAuth
        </button>
        <button
          type="button"
          onClick={() => setTab('local')}
          className={`flex-1 py-2 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            tab === 'local'
              ? 'bg-white text-zinc-950 shadow-sm'
              : 'text-zinc-600 hover:text-zinc-950'
          }`}
        >
          Local Vault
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

      {tab === 'repo' && (
        <form onSubmit={handleRepoSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="login-repo" className="block text-xs font-medium text-zinc-700 mb-1.5">
              GitHub Repository <span className="text-zinc-400 font-normal">(optional)</span>
            </label>
            <div className="relative">
              <FolderGit2
                className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="login-repo"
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
              Leave blank to pick from your repositories or create a private storage repo after signing in.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="login-token" className="text-xs font-medium text-zinc-700">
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
                id="login-token"
                type={showToken ? 'text' : 'password'}
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="github_pat_... or ghp_..."
                autoComplete="off"
                spellCheck={false}
                required
                className="w-full h-10 pl-9 pr-10 rounded-lg border border-zinc-200 bg-zinc-50 text-sm font-mono text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? 'Hide token' : 'Show token'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
              Grant <span className="font-medium text-zinc-700">Contents: Read and write</span> on your chosen repository. Your token stays strictly in server memory for your session.
            </p>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || !tokenInput.trim()}
            className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSubmitting ? 'Signing in...' : 'Sign In & Connect Repo'}
            {!isSubmitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </form>
      )}

      {tab === 'oauth' && (
        <div className="mt-5 space-y-4">
          {status.oauthConfigured ? (
            <>
              <p className="text-xs text-zinc-600 leading-relaxed">
                Sign in with your GitHub account via OAuth to choose any of your repositories or create a new private storage repository.
              </p>
              <button
                type="button"
                onClick={onOAuthLogin}
                disabled={isSubmitting}
                className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isSubmitting ? 'Waiting for GitHub...' : 'Continue with GitHub'}
                {!isSubmitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
              </button>
            </>
          ) : (
            <div className="space-y-3 text-xs text-zinc-600 leading-relaxed">
              <p className="text-zinc-900 font-medium">
                GitHub OAuth is not configured on this server yet.
              </p>
              <p>
                To enable one-click login for all visitors, register an OAuth App in GitHub Developer Settings with callback URL:
              </p>
              <div className="p-2.5 rounded-lg bg-zinc-50 border border-zinc-200 font-mono text-[11px] text-zinc-800 break-all">
                {status.callbackUrl}
              </div>
              <p>
                Then set <span className="font-mono text-zinc-800">GITHUB_CLIENT_ID</span> and{' '}
                <span className="font-mono text-zinc-800">GITHUB_CLIENT_SECRET</span> in Secrets, or use the{' '}
                <button
                  type="button"
                  onClick={() => setTab('repo')}
                  className="text-zinc-950 font-medium underline underline-offset-2 cursor-pointer"
                >
                  Repo + Token
                </button>{' '}
                tab to sign in right now.
              </p>
            </div>
          )}
        </div>
      )}

      {tab === 'local' && (
        <form onSubmit={handleLocalSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="vault-passcode" className="block text-xs font-medium text-zinc-700 mb-1.5">
              {status.requiresClaim
                ? 'Create host vault passcode (min 4 characters)'
                : 'Host Vault Passcode'}
            </label>
            <input
              id="vault-passcode"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={
                status.requiresClaim
                  ? 'Set passcode for local storage/'
                  : 'Enter passcode for local storage/'
              }
              required
              minLength={4}
              className="w-full h-10 px-3 rounded-lg border border-zinc-200 bg-zinc-50 text-sm text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900 transition-colors"
            />
            <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
              Stores files inside this host repository’s <span className="font-mono text-zinc-700">storage/</span> folder{status.repo ? ` (${status.repo.fullName})` : ''}.
            </p>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || passcode.trim().length < 4}
            className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSubmitting
              ? 'Opening local vault...'
              : status.requiresClaim
                ? 'Create Passcode & Open Vault'
                : 'Unlock Local Vault'}
            {!isSubmitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </form>
      )}
    </div>
  );
}
