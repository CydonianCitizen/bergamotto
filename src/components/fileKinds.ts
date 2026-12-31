const kinds = [
  { one: 'image', many: 'images', extensions: ['png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'svg', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif'] },
  { one: 'video', many: 'videos', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'mts', 'm2ts', '3gp', 'ogv'] },
  { one: 'audio file', many: 'audio files', extensions: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'oga', 'm4a', 'm4b', 'opus', 'wma', 'aif', 'aiff', 'ac3', 'amr', 'mka'] },
  { one: 'archive', many: 'archives', extensions: ['zip', 'tar', 'gz', 'tgz', '7z', 'bz2', 'tbz2', 'xz', 'txz', 'rar'] },
];
const anyFile = { one: 'file', many: 'files', extensions: [] };

export function extensionOf(file: string) {
  const name = file.split(/[/\\]/).at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Names a selection by what it holds, such as "3 images", or "3 files" when the kinds differ. */
export function describeFiles(files: string[]) {
  const extensions = files.map(extensionOf);
  const kind = kinds.find(item => extensions.every(extension => item.extensions.includes(extension))) ?? anyFile;
  return `${files.length} ${files.length === 1 ? kind.one : kind.many}`;
}

export function describeExtensions(extensions: string[]) {
  return extensions.includes('*') ? 'Any file' : extensions.map(extension => extension.toUpperCase()).join(', ');
}
