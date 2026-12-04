import React, { useRef, useState } from 'react';
import { UploadCloud, X } from 'lucide-react';
import { FileTile } from '../lib/fileIcon';
import { formatBytes } from '../lib/format';

interface UploadDropzoneProps {
  selectedFile: File | null;
  onFileSelect: (file: File | null) => void;
  maxSizeBytes: number;
  blockedExtensions: string[];
  disabled?: boolean;
}

/** Client-side checks are a convenience only — the server enforces size and type again. */
function validate(file: File, maxSizeBytes: number, blocked: string[]): string | null {
  if (file.size === 0) return 'This file is empty.';
  if (file.size > maxSizeBytes) return `This file is ${formatBytes(file.size)}. The limit is ${formatBytes(maxSizeBytes)}.`;
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (ext && blocked.includes(ext)) return `.${ext} files can’t be shared because they can run code on the recipient’s computer.`;
  return null;
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({ selectedFile, onFileSelect, maxSizeBytes, blockedExtensions, disabled }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = (file: File | undefined) => {
    if (!file) return;
    const problem = validate(file, maxSizeBytes, blockedExtensions);
    setError(problem);
    if (!problem) onFileSelect(file);
  };

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {!selectedFile ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            pick(e.dataTransfer.files?.[0]);
          }}
          aria-describedby={error ? 'dropzone-error' : undefined}
          className={`flex w-full flex-col items-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus focus-visible:ring-offset-2 ${
            isDragging ? 'border-vault-accent bg-vault-accent-soft' : 'border-vault-strong bg-vault-bg/40 hover:border-vault-strong hover:bg-vault-muted/60'
          }`}
        >
          <span className={`mb-3 flex h-11 w-11 items-center justify-center rounded-full border ${isDragging ? 'border-vault-accent/30 bg-vault-surface text-vault-accent-ink' : 'border-vault-border bg-vault-surface text-vault-slate'}`} aria-hidden="true">
            <UploadCloud className="h-5 w-5" />
          </span>
          <span className="text-sm font-semibold text-vault-navy">
            Choose a file <span className="font-normal text-vault-slate">or drag it here</span>
          </span>
          <span className="mt-1 text-xs text-vault-slate">Any file type except executables · up to {formatBytes(maxSizeBytes)}</span>
        </button>
      ) : (
        <div className="flex items-center gap-3.5 rounded-2xl border border-vault-border bg-vault-bg/50 p-4">
          <FileTile name={selectedFile.name} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-vault-navy" title={selectedFile.name}>
              {selectedFile.name}
            </p>
            <p className="text-xs text-vault-slate">{formatBytes(selectedFile.size)}</p>
          </div>
          {!disabled && (
            <button
              type="button"
              onClick={() => onFileSelect(null)}
              aria-label={`Remove ${selectedFile.name}`}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-vault-slate/70 hover:bg-vault-surface hover:text-vault-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-focus"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {error && (
        <p id="dropzone-error" role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
};
