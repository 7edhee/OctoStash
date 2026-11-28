import {useEffect, useRef} from 'react';

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

interface AdSlotProps {
  slotId?: string;
  slotEnvName: string;
  label?: string;
  variant?: 'horizontal' | 'rectangle';
  className?: string;
}

const DEFAULT_ADSENSE_CLIENT = 'ca-pub-4880181186821973';
const VALID_CLIENT_RE = /^ca-pub-\d{10,20}$/;
const VALID_SLOT_RE = /^\d{6,20}$/;

function ensureAdSenseScript(clientId: string) {
  if (typeof document === 'undefined') return;
  const existing = document.querySelector<HTMLScriptElement>(
    'script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]',
  );
  if (existing) return;

  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
  document.head.appendChild(script);
}

export function AdSlot({
  slotId,
  slotEnvName,
  label = 'Google AdSense · Responsive Display',
  variant = 'horizontal',
  className = '',
}: AdSlotProps) {
  const pushedRef = useRef(false);
  const rawClient =
    (import.meta.env.VITE_ADSENSE_CLIENT_ID as string | undefined)?.trim() ||
    DEFAULT_ADSENSE_CLIENT;
  const rawSlot = slotId?.trim() || '';

  const clientId = VALID_CLIENT_RE.test(rawClient) ? rawClient : '';
  const validSlot = VALID_SLOT_RE.test(rawSlot) ? rawSlot : '';
  const isConfigured = Boolean(clientId && validSlot);

  useEffect(() => {
    if (!isConfigured || pushedRef.current) return;
    ensureAdSenseScript(clientId);
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      pushedRef.current = true;
    } catch {
      // Ignore AdSense push errors in blocked or local environments
    }
  }, [isConfigured, clientId, validSlot]);

  const minHeightClass = variant === 'rectangle' ? 'min-h-[250px]' : 'min-h-[96px]';

  return (
    <aside
      aria-label="Advertisement"
      className={`w-full space-y-1.5 ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-4 text-[11px] text-zinc-400">
        <span>Advertisement</span>
        {!isConfigured && (
          <span className="font-mono">
            {variant === 'rectangle' ? '300×250' : 'Responsive 728×90'}
          </span>
        )}
      </div>

      {isConfigured ? (
        <div className={`w-full bg-white border border-zinc-200 rounded-xl overflow-hidden flex items-center justify-center ${minHeightClass}`}>
          <ins
            className="adsbygoogle block w-full"
            style={{display: 'block'}}
            data-ad-client={clientId}
            data-ad-slot={validSlot}
            data-ad-format={variant === 'rectangle' ? 'rectangle' : 'auto'}
            data-full-width-responsive="true"
          />
        </div>
      ) : (
        <div
          className={`w-full rounded-xl border border-dashed border-zinc-300 bg-white/70 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${minHeightClass}`}
        >
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-zinc-700">{label}</p>
            <p className="text-xs text-zinc-500">
              Auto Ads script active (<span className="font-mono text-zinc-700">{clientId}</span>). Optional manual slot: set{' '}
              <span className="font-mono text-zinc-700">{slotEnvName}</span> in environment secrets.
            </p>
          </div>
          <span className="text-[11px] font-mono text-zinc-400 whitespace-nowrap shrink-0">
            AdSense Connected
          </span>
        </div>
      )}
    </aside>
  );
}
