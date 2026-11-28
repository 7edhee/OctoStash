import {ArrowLeft} from 'lucide-react';

export const HOW_IT_WORKS_STEPS = [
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
    title: 'Upload Any File Under 25 MB',
    description:
      'Drop PDFs, images, audio, video, archives, or source code up to 25 MB per file. OctoStash commits each upload directly into the storage/ directory on your repository’s active branch.',
  },
  {
    number: '04',
    title: 'Preview, Rename, and Audit',
    description:
      'Inspect PDFs, images, media, and text inline (decrypting .octostash files locally in browser memory), rename or remove files with automatic GitHub commits, and review every change in the Commit Log.',
  },
];

interface HowItWorksPageProps {
  onBack: () => void;
  backLabel: string;
}

export function HowItWorksPage({onBack, backLabel}: HowItWorksPageProps) {
  return (
    <section aria-labelledby="how-it-works-heading" className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-zinc-500">How It Works</p>
          <h1
            id="how-it-works-heading"
            className="text-2xl sm:text-4xl font-bold tracking-tight text-zinc-950 text-balance"
          >
            From browser dropzone to versioned GitHub storage in four steps.
          </h1>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Upload files up to 25 MB directly into your connected repository’s <span className="font-mono text-xs text-zinc-800">storage/</span> directory with optional client-side encryption.
          </p>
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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {HOW_IT_WORKS_STEPS.map((step) => (
          <div
            key={step.number}
            className="bg-white border border-zinc-200 rounded-xl p-6 space-y-2.5"
          >
            <h2 className="text-base font-semibold text-zinc-950 tracking-tight">
              <span className="font-mono text-sm text-zinc-400 mr-2 tabular-nums">
                {step.number}.
              </span>
              {step.title}
            </h2>
            <p className="text-sm text-zinc-600 leading-relaxed">{step.description}</p>
          </div>
        ))}
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-200">
          <h2 className="text-sm font-semibold text-zinc-950">Storage Modes at a Glance</h2>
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
                <td className="py-3.5 px-6 font-mono tabular-nums">25 MB per file</td>
                <td className="py-3.5 px-6 font-mono tabular-nums">25 MB per file</td>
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
