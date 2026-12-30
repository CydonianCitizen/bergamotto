import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { errorText } from '../ipc';

export function CopyButton({ text, label = 'Copy', title, ariaLabel, className = 'button secondary sm icon-text', onError }: {
  text: string;
  label?: string;
  title?: string;
  ariaLabel?: string;
  className?: string;
  /** Receives the failure, or an empty string after a successful copy. */
  onError?: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      onError?.('');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      onError?.(errorText(error));
    }
  }

  return (
    <button type="button" className={className} title={title} aria-label={ariaLabel} onClick={() => void copy()}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
      {copied ? 'Copied' : label}
    </button>
  );
}
