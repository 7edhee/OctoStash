import {ArrowLeft} from 'lucide-react';

interface PrivacyPolicyPageProps {
  onBack: () => void;
  backLabel: string;
}

export function PrivacyPolicyPage({onBack, backLabel}: PrivacyPolicyPageProps) {
  return (
    <section aria-labelledby="privacy-heading" className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <span>Privacy Policy</span>
            <span aria-hidden="true">·</span>
            <span>Effective November 27, 2026</span>
          </div>
          <h1
            id="privacy-heading"
            className="text-2xl sm:text-4xl font-bold tracking-tight text-zinc-950 text-balance"
          >
            Zero persistent credentials and isolated repository sessions.
          </h1>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="h-9 px-4 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900 hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          {backLabel}
        </button>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl p-6 sm:p-8 divide-y divide-zinc-200">
        <div className="pb-5 space-y-2">
          <h2 className="text-sm font-semibold text-zinc-950">
            01. Ephemeral Session Credentials
          </h2>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            When you connect a repository via Personal Access Token or GitHub OAuth, OctoStash holds your GitHub access token strictly in active server memory for the duration of your session. Session tokens in the browser live only in React state and are never written to <span className="font-mono text-xs text-zinc-800">localStorage</span>, <span className="font-mono text-xs text-zinc-800">sessionStorage</span>, or tracking cookies.
          </p>
        </div>

        <div className="py-5 space-y-2">
          <h2 className="text-sm font-semibold text-zinc-950">
            02. File Handling &amp; Client-Side Encryption
          </h2>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            In Repo Login mode, uploaded files are validated up to 25 MB, forwarded directly over HTTPS to commit into your selected GitHub repository’s <span className="font-mono text-xs text-zinc-800">storage/</span> path, and never retained on host disk. When AES-256-GCM encryption is turned on, encryption and decryption run strictly inside your browser; your passphrase never leaves your device.
          </p>
        </div>

        <div className="py-5 space-y-2">
          <h2 className="text-sm font-semibold text-zinc-950">
            03. Host Local Vault &amp; Third-Party GitHub Storage
          </h2>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            If you choose the Local Vault option, files are written to this host repository’s <span className="font-mono text-xs text-zinc-800">storage/</span> directory and the vault passcode is stored locally as a salted <span className="font-mono text-xs text-zinc-800">scrypt</span> hash. Files committed to GitHub are subject to your repository visibility settings (private or public) and GitHub’s Privacy Statement.
          </p>
        </div>

        <div className="pt-5 space-y-2">
          <h2 className="text-sm font-semibold text-zinc-950">
            04. Advertising, Access Control &amp; Revocation
          </h2>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            OctoStash uses no internal behavioral trackers. Where Google AdSense is enabled, Google and its partners may use cookies to serve relevant ads based on prior visits to this or other websites; you can manage or opt out of personalized advertising anytime in{' '}
            <a
              href="https://adssettings.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-900 underline underline-offset-2 hover:text-zinc-950"
            >
              Google Ads Settings
            </a>
            . You can also sign out at any time to purge your server session immediately, delete stored files directly from the workspace, or revoke token and OAuth access from your GitHub account settings.
          </p>
        </div>
      </div>
    </section>
  );
}
