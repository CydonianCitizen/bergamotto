import convertAudio from '../../../shared/starter-pack/ffmpeg-convert-audio.json';
import convertVideo from '../../../shared/starter-pack/ffmpeg-convert.json';
import convertImage from '../../../shared/starter-pack/imagemagick-convert.json';
import extractArchive from '../../../shared/starter-pack/unzip-files.json';
import archiveFiles from '../../../shared/starter-pack/zip-files.json';
import type { ActionDescriptor } from '../../types/actions';
import { newAction } from './manifest';

export const recipes: {
  id: string;
  title: string;
  description: string;
  icon: string;
  /** Opens the advanced settings, because the action does nothing useful until they are edited. */
  advanced?: boolean;
  create: () => Partial<ActionDescriptor>;
}[] = [
  {
    id: 'image-convert',
    title: 'Convert an image',
    description: 'Choose PNG, JPG, WebP, AVIF, TIFF or ICO on the wheel',
    icon: 'image',
    create: () => ({
      ...structuredClone(convertImage) as ActionDescriptor,
      id: newAction().id,
    }),
  },
  {
    id: 'video-convert',
    title: 'Convert a video',
    description: 'Choose MP4, MOV, MKV, WebM, AVI or GIF on the wheel',
    icon: 'video',
    create: () => ({
      ...structuredClone(convertVideo) as ActionDescriptor,
      id: newAction().id,
    }),
  },
  {
    id: 'audio-convert',
    title: 'Convert audio',
    description: 'Choose MP3, WAV, FLAC, M4A, OGG or Opus on the wheel',
    icon: 'audio',
    create: () => ({
      ...structuredClone(convertAudio) as ActionDescriptor,
      id: newAction().id,
    }),
  },
  {
    id: 'video-compress',
    title: 'Compress a video',
    description: 'Make it smaller, keep it as MP4',
    icon: 'video',
    create: () => ({
      label: 'Compress video',
      icon: 'video',
      matching: { extensions: ['mp4', 'mov', 'mkv'], cardinality: 'each' },
      executor: {
        type: 'process',
        program: 'ffmpeg',
        args: ['-i', '${input}', '-vcodec', 'libx264', '-crf', '28', '${output}'],
        timeoutSeconds: 600,
      },
      output: { mode: 'file', extension: 'mp4', suffix: '-compressed', overwriteOriginal: false },
    }),
  },
  {
    id: 'archive',
    title: 'Archive files',
    description: 'Choose ZIP, TAR.GZ or TAR.XZ on the wheel',
    icon: 'archive',
    create: () => ({
      ...structuredClone(archiveFiles) as ActionDescriptor,
      id: newAction().id,
    }),
  },
  {
    id: 'extract',
    title: 'Extract an archive',
    description: 'Unpack ZIP and TAR into a new folder',
    icon: 'folder',
    create: () => ({
      ...structuredClone(extractArchive) as ActionDescriptor,
      id: newAction().id,
    }),
  },
  {
    id: 'webhook',
    title: 'Send to a web address',
    description: 'Upload the files to a webhook',
    icon: 'cloud-upload',
    // Off until someone has checked the address, because running it sends files away.
    create: () => ({
      label: 'Send files',
      enabled: false,
      icon: 'cloud-upload',
      matching: { extensions: ['*'], cardinality: 'batch' },
      executor: { type: 'webhook', method: 'POST', url: '', fileFieldName: 'file', timeoutSeconds: 60 },
      output: { mode: 'none', overwriteOriginal: false },
    }),
  },
  {
    id: 'script',
    title: 'Run a script',
    description: 'Your own Python or shell script',
    icon: 'code',
    advanced: true,
    create: () => ({
      label: 'Run script',
      icon: 'code',
      matching: { extensions: ['*'], cardinality: 'batch' },
      executor: {
        type: 'script',
        interpreter: 'python3',
        scriptBody: 'import sys\n\nfor path in sys.argv[1:]:\n    print(f"Working on: {path}")\n',
        timeoutSeconds: 120,
      },
      output: { mode: 'stdout', overwriteOriginal: false },
    }),
  },
  {
    id: 'command',
    title: 'Run a command',
    description: 'Any program on this computer',
    icon: 'terminal',
    advanced: true,
    create: () => ({
      label: 'Run command',
      icon: 'terminal',
      matching: { extensions: ['*'], cardinality: 'single' },
      executor: { type: 'process', program: 'echo', args: ['Selected file is:', '${input}'], timeoutSeconds: 30 },
      output: { mode: 'stdout', overwriteOriginal: false },
    }),
  },
  {
    id: 'pipeline',
    title: 'Chain actions',
    description: 'Run several actions, one after the other',
    icon: 'merge',
    create: () => ({
      label: 'Chain',
      icon: 'merge',
      matching: { extensions: ['*'], cardinality: 'each' },
      executor: { type: 'pipeline', steps: [], timeoutSeconds: 300 },
      output: { mode: 'none', overwriteOriginal: false },
    }),
  },
];
