export const APP_VERSION = '0.0.6-alpha';

export type Platform = 'macos' | 'windows' | 'linux';
export type ModifierKey = 'Shift' | 'Ctrl' | 'Alt' | 'Alt+Shift' | 'Ctrl+Shift' | 'Ctrl+Alt';

export interface AppSettings {
  globalHookEnabled: boolean;
  modifierKey: ModifierKey;
  globalShortcut: string;
  customPaths: string[];
  toolOverrides: Record<string, string>;
  launchAtStartup: boolean;
  launchSilently: boolean;
}

export interface FileManagerMenuStatus {
  supported: boolean;
  installed: boolean;
}

export type ToolSource = 'system' | 'managed' | 'missing';

export interface ToolStatus {
  tool: string;
  path: string | null;
  message: string | null;
  source: ToolSource;
}

export interface ManagedToolInfo {
  id: string;
  name: string;
  description: string;
  status: ToolSource;
  version: string | null;
  installedPath: string | null;
  licenseName: string;
  licenseUrl: string;
  isCopyleft: boolean;
  sourceUrl: string;
  estimatedSizeBytes: number;
  installedSizeBytes: number | null;
  supportedOnCurrentPlatform: boolean;
  manualInstructions: string | null;
}

export interface ToolDownloadProgress {
  tool: string;
  downloadedBytes: number;
  totalBytes: number | null;
  stage: 'downloading' | 'extracting' | 'verifying';
}

export type PackCollision = 'reject' | 'overwrite' | 'duplicate';
export interface PackPreview {
  count: number;
  collisions: string[];
  revision: string;
}
export type Cardinality = 'single' | 'each' | 'batch';
export type OutputMode = 'none' | 'file' | 'clipboard' | 'stdout';

export interface MatchingRule {
  extensions: string[];
  cardinality: Cardinality;
}

export type ExecutorConfig = {
  type: 'process';
  program: string;
  args?: string[];
  workingDirectory?: string;
  env?: Record<string, string>;
  timeoutSeconds?: number;
} | {
  type: 'script';
  interpreter: string;
  scriptBody?: string;
  scriptPath?: string;
  timeoutSeconds?: number;
} | {
  type: 'webhook';
  method: string;
  url: string;
  headers?: Record<string, string>;
  fileFieldName?: string;
  credentialKey?: string;
  timeoutSeconds?: number;
} | {
  type: 'pipeline';
  steps: string[];
  timeoutSeconds?: number;
};

export interface OutputConfig {
  mode: OutputMode;
  extension?: string;
  suffix?: string;
  overwriteOriginal?: boolean;
  /** Formats to choose from when the action runs. The chosen one replaces `extension`. */
  formats?: OutputFormat[];
}

export interface OutputFormat {
  label: string;
  extension: string;
  /** Takes the place of the `${format_args}` argument. */
  args?: string[];
}

export interface ActionDescriptor {
  schemaVersion: number;
  id: string;
  label: string;
  description?: string;
  icon?: string;
  sortOrder?: number;
  accentColor?: string;
  enabled: boolean;
  platforms: Platform[];
  matching: MatchingRule;
  executor: ExecutorConfig;
  output: OutputConfig;
}

export interface WheelPresentation {
  files: string[];
  actions: ActionDescriptor[];
  dragSession: number | null;
  modifierKey: ModifierKey;
}

export interface ActionProgress {
  actionId: string;
  completed: number;
  total: number;
}

export interface JobProgress extends ActionProgress {
  jobId: string;
  label: string;
  fraction: number;
  status: 'running' | 'cancelling' | 'succeeded' | 'cancelled' | 'failed';
  message: string;
  hasOutput: boolean;
  showInHud: boolean;
}

export interface JobSnapshot {
  revision: number;
  jobs: JobProgress[];
}
