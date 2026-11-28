import {useState} from 'react';
import {ArrowLeft, ChevronDown} from 'lucide-react';

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'file-types-size',
    question: 'What file types and sizes does OctoStash support?',
    answer:
      'You can upload any file type—including PDFs, images, audio, video, compressed archives, office documents, and code—up to 25 MB per file. Inline browser preview supports PDFs, common images, audio/video media, and plain text.',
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

interface FaqPageProps {
  onBack: () => void;
  backLabel: string;
}

export function FaqPage({onBack, backLabel}: FaqPageProps) {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);

  return (
    <section aria-labelledby="faq-heading" className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-zinc-500">FAQ</p>
          <h1
            id="faq-heading"
            className="text-2xl sm:text-4xl font-bold tracking-tight text-zinc-950 text-balance"
          >
            Frequently asked questions
          </h1>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Answers about repository isolation, the 25 MB upload limit, and client-side AES-256-GCM encryption.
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
