import {useState} from 'react';
import {ArrowRight, Lock} from 'lucide-react';
import type {VaultStatus} from '../types/vault';

interface ConnectPanelProps {
  status: VaultStatus;
  isSubmitting: boolean;
  error: string | null;
  onUnlock: (passcode: string, isClaim: boolean) => Promise<void>;
}

export function ConnectPanel({
  status,
  isSubmitting,
  error,
  onUnlock,
}: ConnectPanelProps) {
  const [passcode, setPasscode] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode.trim().length < 4) return;
    await onUnlock(passcode.trim(), status.requiresClaim);
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-xl p-6 sm:p-8">
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-zinc-200">
        <div>
          <h2 className="text-lg font-semibold text-zinc-950 tracking-tight">
            {status.requiresClaim ? 'Set Up Current Repo Vault' : 'Unlock Current Repo Vault'}
          </h2>
          <p className="text-xs font-mono text-zinc-500 mt-1">
            {status.repo
              ? `storage/ · synced with ${status.repo.fullName}`
              : 'storage/ · inside this repository'}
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

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="vault-passcode" className="block text-xs font-medium text-zinc-700 mb-1.5">
            {status.requiresClaim
              ? 'Create a vault passcode (min 4 characters)'
              : 'Vault Passcode'}
          </label>
          <input
            id="vault-passcode"
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder={
              status.requiresClaim
                ? 'Choose a passcode to protect your repository files'
                : 'Enter passcode to open storage/'
            }
            autoFocus
            required
            minLength={4}
            className="w-full h-10 px-3 rounded-lg border border-zinc-200 bg-zinc-50 text-sm text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-900 transition-colors"
          />
          <p className="mt-2 text-xs text-zinc-500 leading-relaxed">
            {status.requiresClaim
              ? 'Files upload immediately into this repository’s storage/ folder and commit automatically to GitHub once linked.'
              : 'Enter your vault passcode to upload, preview, and sync files in storage/.'}
          </p>
        </div>

        <button
          type="submit"
          disabled={isSubmitting || passcode.trim().length < 4}
          className="w-full h-10 px-4 rounded-lg bg-zinc-950 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isSubmitting
            ? 'Opening storage...'
            : status.requiresClaim
              ? 'Create Passcode & Open Storage'
              : 'Unlock Storage'}
          {!isSubmitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
        </button>
      </form>
    </div>
  );
}
