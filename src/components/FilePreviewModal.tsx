import {useEffect, useState} from 'react';
import {Download, ExternalLink, FileText, Lock, X} from 'lucide-react';
import {decryptVaultBytes, formatBytes, inferMimeType} from '../lib/cryptoVault';
import type {VaultFile} from '../types/vault';

interface FilePreviewModalProps {
  file: VaultFile | null;
  sessionToken: string;
  vaultPassphrase: string;
  onUnlockPassphrase: (passphrase: string) => void;
  onClose: () => void;
}

export function FilePreviewModal({
  file,
  sessionToken,
  vaultPassphrase,
  onUnlockPassphrase,
  onClose,
}: FilePreviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPassphrase, setNeedsPassphrase] = useState(false);
  const [promptPassphrase, setPromptPassphrase] = useState('');
  const [rawBuffer, setRawBuffer] = useState<ArrayBuffer | null>(null);

  const [previewKind, setPreviewKind] = useState<'pdf' | 'image' | 'video' | 'audio' | 'text' | 'binary' | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [decryptedSize, setDecryptedSize] = useState<number | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>('application/octet-stream');

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    const cleanupUrl = () => {
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
        createdUrl = null;
      }
    };

    if (!file) {
      return;
    }

    const preparePreview = (bytes: Uint8Array, mimeType: string, displayName: string) => {
      const mime = mimeType && mimeType !== 'application/octet-stream' ? mimeType : inferMimeType(displayName);
      setResolvedMime(mime);
      setDecryptedSize(bytes.byteLength);

      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);

      if (mime === 'application/pdf') {
        const url = URL.createObjectURL(new Blob([copy.buffer], {type: 'application/pdf'}));
        createdUrl = url;
        setObjectUrl(url);
        setTextContent(null);
        setPreviewKind('pdf');
      } else if (mime.startsWith('image/')) {
        const url = URL.createObjectURL(new Blob([copy.buffer], {type: mime}));
        createdUrl = url;
        setObjectUrl(url);
        setTextContent(null);
        setPreviewKind('image');
      } else if (mime.startsWith('video/')) {
        const url = URL.createObjectURL(new Blob([copy.buffer], {type: mime}));
        createdUrl = url;
        setObjectUrl(url);
        setTextContent(null);
        setPreviewKind('video');
      } else if (mime.startsWith('audio/')) {
        const url = URL.createObjectURL(new Blob([copy.buffer], {type: mime}));
        createdUrl = url;
        setObjectUrl(url);
        setTextContent(null);
        setPreviewKind('audio');
      } else if (mime.startsWith('text/') || mime === 'application/json') {
        const decoded = new TextDecoder().decode(copy.subarray(0, 512_000));
        setTextContent(decoded);
        setObjectUrl(null);
        setPreviewKind('text');
      } else {
        const url = URL.createObjectURL(new Blob([copy.buffer], {type: mime}));
        createdUrl = url;
        setObjectUrl(url);
        setTextContent(null);
        setPreviewKind('binary');
      }
    };

    const loadFile = async () => {
      setLoading(true);
      setError(null);
      setNeedsPassphrase(false);
      setPreviewKind(null);
      setObjectUrl(null);
      setTextContent(null);

      try {
        const params = new URLSearchParams({path: file.path});
        const res = await fetch(`/api/files/raw?${params.toString()}`, {
          headers: {Authorization: `Bearer ${sessionToken}`},
        });
        if (!res.ok) {
          throw new Error('Could not retrieve file from storage.');
        }
        const buffer = await res.arrayBuffer();
        if (!active) return;
        setRawBuffer(buffer);

        if (file.isEncrypted) {
          if (!vaultPassphrase) {
            setNeedsPassphrase(true);
            setLoading(false);
            return;
          }
          const decrypted = await decryptVaultBytes(buffer, vaultPassphrase);
          if (!active) return;
          preparePreview(decrypted.bytes, decrypted.meta.mimeType, decrypted.meta.name || file.displayName);
        } else {
          preparePreview(new Uint8Array(buffer), inferMimeType(file.displayName), file.displayName);
        }
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Preview failed';
        setError(msg);
        if (file.isEncrypted) {
          setNeedsPassphrase(true);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void loadFile();

    return () => {
      active = false;
      cleanupUrl();
    };
  }, [file, sessionToken, vaultPassphrase]);

  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, onClose]);

  if (!file) return null;

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptPassphrase || !rawBuffer) return;
    setLoading(true);
    setError(null);
    try {
      const decrypted = await decryptVaultBytes(rawBuffer, promptPassphrase);
      onUnlockPassphrase(promptPassphrase);
      const mime =
        decrypted.meta.mimeType && decrypted.meta.mimeType !== 'application/octet-stream'
          ? decrypted.meta.mimeType
          : inferMimeType(decrypted.meta.name || file.displayName);
      setResolvedMime(mime);
      setDecryptedSize(decrypted.bytes.byteLength);
      setNeedsPassphrase(false);

      const copy = new Uint8Array(decrypted.bytes.byteLength);
      copy.set(decrypted.bytes);

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }

      if (mime === 'application/pdf') {
        setObjectUrl(URL.createObjectURL(new Blob([copy.buffer], {type: 'application/pdf'})));
        setPreviewKind('pdf');
      } else if (mime.startsWith('image/')) {
        setObjectUrl(URL.createObjectURL(new Blob([copy.buffer], {type: mime})));
        setPreviewKind('image');
      } else if (mime.startsWith('video/')) {
        setObjectUrl(URL.createObjectURL(new Blob([copy.buffer], {type: mime})));
        setPreviewKind('video');
      } else if (mime.startsWith('audio/')) {
        setObjectUrl(URL.createObjectURL(new Blob([copy.buffer], {type: mime})));
        setPreviewKind('audio');
      } else if (mime.startsWith('text/') || mime === 'application/json') {
        setTextContent(new TextDecoder().decode(copy.subarray(0, 512_000)));
        setPreviewKind('text');
      } else {
        setObjectUrl(URL.createObjectURL(new Blob([copy.buffer], {type: mime})));
        setPreviewKind('binary');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to decrypt with this passphrase.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadDecrypted = () => {
    if (!file) return;
    if (objectUrl) {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = file.displayName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } else if (textContent !== null) {
      const blob = new Blob([textContent], {type: resolvedMime});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.displayName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.displayName}`}
    >
      <div className="bg-white border border-zinc-200 rounded-xl w-full max-w-5xl h-[86vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-zinc-200 bg-white">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-zinc-950 truncate">{file.displayName}</h3>
            <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5 font-mono tabular-nums">
              <span>{formatBytes(decryptedSize ?? file.size)}</span>
              <span aria-hidden="true">·</span>
              <span>{file.isEncrypted ? 'AES-256-GCM decrypted in browser' : 'Stored in repository'}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{file.repoPath}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(objectUrl || textContent !== null) && (
              <button
                type="button"
                onClick={handleDownloadDecrypted}
                className="h-9 px-3 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download
              </button>
            )}
            {file.htmlUrl && (
              <a
                href={file.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-3 rounded-lg border border-zinc-200 text-zinc-700 text-xs font-medium hover:bg-zinc-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                GitHub
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="h-9 w-9 rounded-lg border border-zinc-200 text-zinc-600 hover:text-zinc-950 hover:bg-zinc-50 transition-colors inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-zinc-100 overflow-auto flex items-center justify-center p-4">
          {loading && (
            <div className="text-sm text-zinc-600">
              {file.isEncrypted ? 'Fetching and decrypting file...' : 'Loading file...'}
            </div>
          )}

          {!loading && needsPassphrase && (
            <form
              onSubmit={handleUnlockSubmit}
              className="w-full max-w-sm bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2.5 text-zinc-950">
                <Lock className="w-4 h-4 text-zinc-500" aria-hidden="true" />
                <h4 className="text-sm font-semibold">Enter Encryption Passphrase</h4>
              </div>
              <p className="text-xs text-zinc-500 leading-relaxed">
                This file is encrypted with AES-256-GCM. Enter the encryption passphrase used during upload to decrypt it locally.
              </p>
              {error && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {error}
                </div>
              )}
              <input
                type="password"
                value={promptPassphrase}
                onChange={(e) => setPromptPassphrase(e.target.value)}
                placeholder="Encryption passphrase"
                autoFocus
                required
                className="w-full h-10 px-3 rounded-lg border border-zinc-200 text-sm focus:outline-none focus:border-zinc-900"
              />
              <button
                type="submit"
                className="w-full h-10 rounded-lg bg-zinc-950 text-white text-xs font-medium hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Decrypt & Preview
              </button>
            </form>
          )}

          {!loading && !needsPassphrase && error && (
            <div className="max-w-md bg-white border border-red-200 rounded-xl p-5 text-sm text-red-700">
              {error}
            </div>
          )}

          {!loading && !needsPassphrase && !error && previewKind === 'pdf' && objectUrl && (
            <iframe
              src={objectUrl}
              title={file.displayName}
              className="w-full h-full rounded-lg border border-zinc-200 bg-white"
            />
          )}

          {!loading && !needsPassphrase && !error && previewKind === 'image' && objectUrl && (
            <img
              src={objectUrl}
              alt={file.displayName}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain rounded-lg border border-zinc-200 bg-white"
            />
          )}

          {!loading && !needsPassphrase && !error && previewKind === 'video' && objectUrl && (
            <video
              src={objectUrl}
              controls
              className="max-w-full max-h-full rounded-lg border border-zinc-200 bg-black"
            />
          )}

          {!loading && !needsPassphrase && !error && previewKind === 'audio' && objectUrl && (
            <div className="bg-white border border-zinc-200 rounded-xl p-6 w-full max-w-md space-y-3 text-center">
              <p className="text-sm font-medium text-zinc-900 truncate">{file.displayName}</p>
              <audio src={objectUrl} controls className="w-full" />
            </div>
          )}

          {!loading && !needsPassphrase && !error && previewKind === 'text' && textContent !== null && (
            <pre className="w-full h-full overflow-auto bg-white border border-zinc-200 rounded-lg p-5 text-xs font-mono text-zinc-800 leading-relaxed whitespace-pre-wrap break-words">
              {textContent}
            </pre>
          )}

          {!loading && !needsPassphrase && !error && previewKind === 'binary' && (
            <div className="bg-white border border-zinc-200 rounded-xl p-8 text-center max-w-sm space-y-3">
              <FileText className="w-8 h-8 text-zinc-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-zinc-900">
                Inline preview is unavailable for this file type.
              </p>
              <p className="text-xs text-zinc-500">
                Use the Download button above to save the {file.isEncrypted ? 'decrypted ' : ''}file to your device.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
