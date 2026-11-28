import {useState} from 'react';
import {ArrowLeft, ChevronDown} from 'lucide-react';

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const HOW_IT_WORKS_STEPS = [
  {
    number: '01',
    title: 'Connect Your Repository',
    description:
      'Sign in with a GitHub Personal Access Token (Repo + Token), one-click GitHub OAuth, or the host Local Vault. Pick an existing repository or create a new private storage repo directly from your workspace.',
  },
  {
    number: '02',
    title: 'Enable Optional Client Encryption',
    description:
      'Before dropping files, switch on AES-256-GCM encryption and enter or generate a passphrase. Your browser derives a 256-bit key with PBKDF2-SHA256 (250,000 iterations) and wraps each file as a .octostash archive.',
  },
  {
    number: '03',
    title: 'Upload Any File Under 30 MB',
    description:
      'Drop PDFs, images, audio, video, archives, or source code up to 30 MB per file. OctoStash commits each upload directly into the storage/ directory on your repository’s active branch.',
  },
  {
    number: '04',
    title: 'Preview, Rename, and Audit',
    description:
      'Inspect PDFs, images, media, and text inline (decrypting .octostash files locally in browser memory), rename or remove files with automatic GitHub commits, and review every change in the Commit Log.',
  },
];

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'file-types-size',
    question: 'What file types and sizes does OctoStash support?',
    answer:
      'You can upload any file type—including PDFs, images, audio, video, compressed archives, office documents, and code—up to 30 MB per file. Inline browser preview supports PDFs, common images, audio/video media, and plain text.',
  },
  {
    id: 'repo-isolation',
    question: 'If anyone logs in with their repository, can other users see their files?',
    answer:
      'No. Each Repo Login session is isolated in ephemeral server memory and bound strictly to that user’s authenticated GitHub credentials. Requests never touch another user’s repository or the host server’s local storage folder.',
  },
  {
    id: 'where-stored',
    question: 'Where are uploaded files stored?',
    answer:
      'In Repo Login mode, files are committed directly into the storage/ directory of the GitHub repository you choose (or create). In Local Vault mode, files are saved inside the host repository’s storage/ folder and can optionally auto-sync to a linked GitHub repository.',
  },
  {
    id: 'how-encryption-works',
    question: 'How does AES-256-GCM encryption protect my uploads?',
    answer:
      'When enabled, encryption happens exclusively inside your browser via the Web Crypto API before any bytes leave your device. Each file receives a unique 16-byte random salt and 12-byte IV, so neither the server nor GitHub ever receives your passphrase or plaintext file.',
  },
  {
    id: 'lost-passphrase',
    question: 'What happens if I forget my encryption passphrase?',
    answer:
      'OctoStash never transmits or stores your encryption passphrase on the server or in GitHub. If a passphrase is lost, encrypted .octostash files cannot be decrypted or recovered—always keep your passphrase in a trusted password manager.',
  },
  {
    id: 'token-storage',
    question: 'Are GitHub tokens saved in cookies or browser storage?',
    answer:
      'No. Session identifiers live strictly in React memory for the current browser tab, and GitHub access tokens remain only in server memory for your active session. Refreshing the tab or signing out immediately clears access.',
  },
  {
    id: 'rename-delete',
    question: 'Do renames and deletions sync automatically to GitHub?',
    answer:
      'Yes. Renaming or deleting a file creates a clean commit in your connected repository under storage/, keeping your repository history accurate without manual Git commands.',
  },
];

interface HowItWorksSectionProps {
  onPrimaryAction?: () => void;
  primaryActionLabel?: string;
}

export function HowItWorksSection({
  onPrimaryAction,
  primaryActionLabel,
}: HowItWorksSectionProps) {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="space-y-8"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-zinc-500">How It Works</p>
          <h2
            id="how-it-works-heading"
            className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-950 text-balance"
          >
            From browser dropzone to versioned GitHub storage in four steps.
          </h2>
        </div>
        {onPrimaryAction && primaryActionLabel && (
          <button
            type="button"
            onClick={onPrimaryAction}
            className="h-9 px-4 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-900 hover:bg-zinc-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
          >
            {primaryActionLabel}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {HOW_IT_WORKS_STEPS.map((step) => (
          <div
            key={step.number}
            className="bg-white border border-zinc-200 rounded-xl p-6 space-y-2.5"
          >
            <h3 className="text-base font-semibold text-zinc-950 tracking-tight">
              <span className="font-mono text-sm text-zinc-400 mr-2 tabular-nums">
                {step.number}.
              </span>
              {step.title}
            </h3>
            <p className="text-sm text-zinc-600 leading-relaxed">{step.description}</p>
          </div>
        ))}
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-200">
          <h3 className="text-sm font-semibold text-zinc-950">Storage Modes at a Glance</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50/70 text-zinc-500 font-medium">
                <th className="py-3 px-6">Capability</th>
                <th className="py-3 px-6">Repo Login (GitHub Mode)</th>
                <th className="py-3 px-6">Local Vault (Host Mode)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 text-zinc-700">
              <tr>
                <td className="py-3.5 px-6 font-medium text-zinc-950">Authentication</td>
                <td className="py-3.5 px-6">GitHub Personal Access Token or OAuth</td>
                <td className="py-3.5 px-6">Host vault passcode</td>
              </tr>
              <tr>
                <td className="py-3.5 px-6 font-medium text-zinc-950">Storage Location</td>
                <td className="py-3.5 px-6">
                  Selected user repository (<span className="font-mono">storage/</span>)
                </td>
                <td className="py-3.5 px-6">
                  Host disk (<span className="font-mono">storage/</span>) + optional GitHub sync
                </td>
              </tr>
              <tr>
                <td className="py-3.5 px-6 font-medium text-zinc-950">Max Upload Size</td>
                <td className="py-3.5 px-6 font-mono tabular-nums">30 MB per file</td>
                <td className="py-3.5 px-6 font-mono tabular-nums">30 MB per file</td>
              </tr>
              <tr>
                <td className="py-3.5 px-6 font-medium text-zinc-950">Client Encryption</td>
                <td className="py-3.5 px-6">Optional AES-256-GCM in browser</td>
                <td className="py-3.5 px-6">Optional AES-256-GCM in browser</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

export function FaqSection() {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);

  return (
    <section id="faq" aria-labelledby="faq-heading" className="space-y-6">
      <div className="space-y-2 pb-6 border-b border-zinc-200">
        <p className="text-xs font-medium text-zinc-500">FAQ</p>
        <h2
          id="faq-heading"
          className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-950 text-balance"
        >
          Frequently asked questions
        </h2>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl divide-y divide-zinc-200">
        {FAQ_ITEMS.map((item) => {
          const isOpen = openId === item.id;
          return (
            <div key={item.id}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={`faq-panel-${item.id}`}
                onClick={() => setOpenId(isOpen ? null : item.id)}
                className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-zinc-50/80 transition-colors cursor-pointer"
              >
                <span className="text-sm font-semibold text-zinc-950">{item.question}</span>
                <ChevronDown
                  className={`w-4 h-4 text-zinc-500 shrink-0 transition-transform duration-200 ${
                    isOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {isOpen && (
                <div
                  id={`faq-panel-${item.id}`}
                  className="px-6 pb-5 text-sm text-zinc-600 leading-relaxed max-w-3xl"
                >
                  {item.answer}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function PrivacyPolicySection() {
  return (
    <section id="privacy" aria-labelledby="privacy-heading" className="space-y-6">
      <div className="space-y-2 pb-6 border-b border-zinc-200">
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <span>Privacy Policy</span>
          <span aria-hidden="true">·</span>
          <span>Effective November 27, 2026</span>
        </div>
        <h2
          id="privacy-heading"
          className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-950 text-balance"
        >
          Zero persistent credentials and isolated repository sessions.
        </h2>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl p-6 sm:p-8 divide-y divide-zinc-200">
        <div className="pb-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-950">
            01. Ephemeral Session Credentials
          </h3>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            When you connect a repository via Personal Access Token or GitHub OAuth, OctoStash holds your GitHub access token strictly in active server memory for the duration of your session. Session tokens in the browser live only in React state and are never written to <span className="font-mono text-xs text-zinc-800">localStorage</span>, <span className="font-mono text-xs text-zinc-800">sessionStorage</span>, or tracking cookies.
          </p>
        </div>

        <div className="py-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-950">
            02. File Handling &amp; Client-Side Encryption
          </h3>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            In Repo Login mode, uploaded files are validated up to 30 MB, forwarded directly over HTTPS to commit into your selected GitHub repository’s <span className="font-mono text-xs text-zinc-800">storage/</span> path, and never retained on host disk. When AES-256-GCM encryption is turned on, encryption and decryption run strictly inside your browser; your passphrase never leaves your device.
          </p>
        </div>

        <div className="py-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-950">
            03. Host Local Vault &amp; Third-Party GitHub Storage
          </h3>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            If you choose the Local Vault option, files are written to this host repository’s <span className="font-mono text-xs text-zinc-800">storage/</span> directory and the vault passcode is stored locally as a salted <span className="font-mono text-xs text-zinc-800">scrypt</span> hash. Files committed to GitHub are subject to your repository visibility settings (private or public) and GitHub’s Privacy Statement.
          </p>
        </div>

        <div className="pt-5 space-y-2">
          <h3 className="text-sm font-semibold text-zinc-950">
            04. Access Control &amp; Revocation
          </h3>
          <p className="text-sm text-zinc-600 leading-relaxed max-w-3xl">
            OctoStash uses no analytics trackers, advertising cookies, or third-party telemetry. You can sign out at any time to purge your server session immediately, delete stored files directly from the workspace, or revoke token and OAuth access from your GitHub account settings.
          </p>
        </div>
      </div>
    </section>
  );
}

interface StandaloneInfoViewProps {
  section: 'how-it-works' | 'faq' | 'privacy';
  onBack: () => void;
  onSwitchSection: (section: 'how-it-works' | 'faq' | 'privacy') => void;
}

export function StandaloneInfoView({
  section,
  onBack,
  onSwitchSection,
}: StandaloneInfoViewProps) {
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="h-9 px-3 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-800 hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Storage Files
        </button>

        <div className="flex items-center gap-1 p-1 bg-zinc-200/70 rounded-lg">
          {(
            [
              {id: 'how-it-works', label: 'How It Works'},
              {id: 'faq', label: 'FAQ'},
              {id: 'privacy', label: 'Privacy Policy'},
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSwitchSection(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === item.id
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {section === 'how-it-works' && <HowItWorksSection />}
      {section === 'faq' && <FaqSection />}
      {section === 'privacy' && <PrivacyPolicySection />}
    </div>
  );
}
