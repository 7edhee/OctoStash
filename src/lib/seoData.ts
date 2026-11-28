export type SeoRoutePath = '/' | '/faq' | '/howitworks' | '/privacypolicy';

export const OG_IMAGE_PATH = '/src/assets/images/octostash_og_card_1795841512496.jpg';

export interface RouteSeoMeta {
  route: SeoRoutePath;
  title: string;
  description: string;
  jsonLd: (canonicalUrl: string, ogImageUrl: string) => Record<string, unknown>;
}

export function normalizeSeoRoute(pathname: string): SeoRoutePath {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalized === '/faq') return '/faq';
  if (normalized === '/howitworks' || normalized === '/how-it-works') return '/howitworks';
  if (normalized === '/privacypolicy' || normalized === '/privacy-policy') return '/privacypolicy';
  return '/';
}

export const ROUTE_SEO: Record<SeoRoutePath, RouteSeoMeta> = {
  '/': {
    route: '/',
    title: 'OctoStash – Encrypted GitHub File Storage Vault',
    description:
      'Upload any file up to 25 MB, encrypt in your browser with AES-256-GCM, and commit automatically into your own GitHub repository.',
    jsonLd: (canonicalUrl, ogImageUrl) => ({
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'OctoStash',
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'All',
      url: canonicalUrl,
      image: ogImageUrl,
      description:
        'Upload any file up to 25 MB, encrypt in your browser with AES-256-GCM, and commit automatically into your own GitHub repository.',
      author: {
        '@type': 'Person',
        name: '7edhee',
        email: '7e.adithyan@gmail.com',
      },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    }),
  },
  '/howitworks': {
    route: '/howitworks',
    title: 'How OctoStash Works – Encrypted GitHub Storage',
    description:
      'Connect any GitHub repository, encrypt files up to 25 MB locally with AES-256-GCM, and commit automatically into storage/.',
    jsonLd: (canonicalUrl) => ({
      '@context': 'https://schema.org',
      '@type': 'HowTo',
      name: 'How to Store Encrypted Files on GitHub with OctoStash',
      description:
        'Connect any GitHub repository, encrypt files up to 25 MB locally with AES-256-GCM, and commit automatically into storage/.',
      url: canonicalUrl,
      step: [
        {
          '@type': 'HowToStep',
          position: 1,
          name: 'Connect Your Repository',
          text: 'Sign in with a GitHub Personal Access Token, GitHub OAuth, or Local Vault and select or create a repository.',
        },
        {
          '@type': 'HowToStep',
          position: 2,
          name: 'Enable Optional Client Encryption',
          text: 'Toggle AES-256-GCM encryption to derive a 256-bit key in your browser with PBKDF2-SHA256 before upload.',
        },
        {
          '@type': 'HowToStep',
          position: 3,
          name: 'Upload Any File Under 25 MB',
          text: 'Drop PDFs, images, audio, video, archives, or code up to 25 MB to commit into storage/.',
        },
        {
          '@type': 'HowToStep',
          position: 4,
          name: 'Preview, Rename, and Audit',
          text: 'Preview files inline, rename or remove entries with automatic commits, and review history in the Commit Log.',
        },
      ],
    }),
  },
  '/faq': {
    route: '/faq',
    title: 'OctoStash FAQ – Limits, Security & Repo Isolation',
    description:
      'Read answers on OctoStash 25 MB upload limits, per-session GitHub repository isolation, client encryption, and file management.',
    jsonLd: (canonicalUrl) => ({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      url: canonicalUrl,
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What file types and sizes does OctoStash support?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'You can upload any file type—including PDFs, images, audio, video, compressed archives, office documents, and code—up to 25 MB per file.',
          },
        },
        {
          '@type': 'Question',
          name: 'If anyone logs in with their repository, can other users see their files?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. Each Repo Login session is isolated in ephemeral server memory and bound strictly to that user’s authenticated GitHub credentials.',
          },
        },
        {
          '@type': 'Question',
          name: 'Where are uploaded files stored?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'In Repo Login mode, files are committed directly into the storage/ directory of the GitHub repository you choose or create.',
          },
        },
        {
          '@type': 'Question',
          name: 'How does AES-256-GCM encryption protect my uploads?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Encryption runs exclusively inside your browser via the Web Crypto API before any bytes leave your device.',
          },
        },
      ],
    }),
  },
  '/privacypolicy': {
    route: '/privacypolicy',
    title: 'OctoStash Privacy Policy – Zero-Tracking Storage',
    description:
      'Learn how OctoStash handles ephemeral GitHub session tokens, client-side AES-256-GCM encryption, and advertising cookie controls.',
    jsonLd: (canonicalUrl) => ({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'OctoStash Privacy Policy',
      url: canonicalUrl,
      dateModified: '2026-11-27',
      description:
        'Learn how OctoStash handles ephemeral GitHub session tokens, client-side AES-256-GCM encryption, and advertising cookie controls.',
    }),
  },
};
