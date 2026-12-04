import { File, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileVideo, type LucideIcon } from 'lucide-react';

const GROUPS: [LucideIcon, string, string[]][] = [
  [FileImage, 'Image', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'bmp', 'tiff']],
  [FileVideo, 'Video', ['mp4', 'mov', 'mkv', 'avi', 'webm']],
  [FileAudio, 'Audio', ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac']],
  [FileArchive, 'Archive', ['zip', 'rar', '7z', 'tar', 'gz', 'tgz']],
  [FileSpreadsheet, 'Spreadsheet', ['xls', 'xlsx', 'csv', 'ods', 'numbers']],
  [FileCode, 'Code', ['json', 'xml', 'html', 'css', 'ts', 'tsx', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'sql', 'yml', 'yaml']],
  [FileText, 'Document', ['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'odt', 'ppt', 'pptx', 'key', 'pages']],
];

export function fileKind(name: string): { Icon: LucideIcon; label: string; ext: string } {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  for (const [Icon, label, exts] of GROUPS) if (exts.includes(ext)) return { Icon, label, ext };
  return { Icon: File, label: 'File', ext };
}

/** Square file-type tile used in cards and lists. */
export function FileTile({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const { Icon, ext } = fileKind(name);
  const box = size === 'lg' ? 'h-14 w-14' : 'h-11 w-11';
  return (
    <div className={`relative flex ${box} shrink-0 items-center justify-center rounded-xl border border-vault-border bg-vault-surface`} aria-hidden="true">
      <Icon className={size === 'lg' ? 'h-6 w-6 text-vault-accent-ink' : 'h-5 w-5 text-vault-accent-ink'} strokeWidth={1.75} />
      {ext && ext.length <= 4 && (
        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded border border-vault-border bg-vault-elevated px-1 font-mono text-[9px] font-medium uppercase leading-[13px] tracking-wide text-vault-navy">
          {ext}
        </span>
      )}
    </div>
  );
}
