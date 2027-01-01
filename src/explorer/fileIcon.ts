import { File, FileArchive, FileCode, FileCog, FileImage, FileJson, FileKey, FileTerminal, FileText, type LucideIcon } from 'lucide-react';

export const fileIcon = (name: string): LucideIcon => {
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'json') return FileJson;
  if (ext && ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'css', 'scss', 'html', 'go', 'py', 'rs', 'php', 'rb', 'java', 'sql', 'vue'].includes(ext)) return FileCode;
  if (ext && ['png', 'jpg', 'jpeg', 'svg', 'webp', 'gif'].includes(ext)) return FileImage;
  if (ext && ['md', 'txt', 'log', 'csv'].includes(ext)) return FileText;
  if (ext && ['sh', 'bash', 'zsh', 'serop'].includes(ext)) return FileTerminal;
  if (ext && ['pem', 'key', 'crt', 'cer', 'pub'].includes(ext)) return FileKey;
  if ((ext && ['yml', 'yaml', 'toml', 'ini', 'conf', 'cfg', 'env'].includes(ext)) || /^(dockerfile|makefile|\.env)/i.test(name)) return FileCog;
  if (ext && ['zip', 'gz', 'tgz', 'tar', 'xz', 'bz2', '7z'].includes(ext)) return FileArchive;
  return File;
};
