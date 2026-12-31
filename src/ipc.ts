import { invoke, type Channel } from '@tauri-apps/api/core';
import type { ActionDescriptor, AppSettings, FileManagerMenuStatus, JobSnapshot, ManagedToolInfo, PackCollision, PackPreview, ToolDownloadProgress, ToolStatus, WheelPresentation } from './types/actions';

export const ipc = {
  listActions: () => invoke<{ actions: ActionDescriptor[]; diagnostics: string[] }>('list_actions'),
  reorderActions: (orderedIds: string[]) => invoke<void>('reorder_actions', { orderedIds }),
  setSecret: (key: string, value: string) => invoke<void>('set_secret', { key, value }),
  hasSecret: (key: string) => invoke<boolean>('has_secret', { key }),
  deleteSecret: (key: string) => invoke<void>('delete_secret', { key }),
  saveAction: (action: ActionDescriptor, expected: ActionDescriptor) => invoke<void>('save_action', { action, expected }),
  createAction: (action: ActionDescriptor) => invoke<void>('create_action', { action }),
  deleteAction: (expected: ActionDescriptor) => invoke<void>('delete_action', { expected }),
  duplicateAction: (id: string) => invoke<ActionDescriptor>('duplicate_action', { id }),
  matchActions: (files: string[]) => invoke<ActionDescriptor[]>('match_actions', { files }),
  claimDragAction: (actionId: string, files: string[], dragSession: number) =>
    invoke<void>('claim_drag_action', { actionId, files, dragSession }),
  invokeAction: (actionId: string, files: string[], dragSession: number | null, format: string | null = null) =>
    invoke<string>('invoke_action', { actionId, files, dragSession, format }),
  cancelJob: (jobId: string) => invoke<void>('cancel_job', { jobId }),
  dismissJob: (jobId: string) => invoke<void>('dismiss_job', { jobId }),
  resizeHud: (height: number) => invoke<void>('resize_hud', { height }),
  jobSnapshot: () => invoke<JobSnapshot>('job_snapshot'),
  jobOutput: (jobId: string) => invoke<string>('job_output', { jobId }),
  openActionsFolder: () => invoke<void>('open_actions_folder'),
  openThirdPartyLicenses: () => invoke<void>('open_third_party_licenses'),
  presentWheel: (files: string[]) => invoke<void>('present_wheel', { files }),
  wheelState: () => invoke<WheelPresentation>('wheel_state'),
  getSettings: () => invoke<AppSettings>('get_settings'),
  saveSettings: ({
    modifierKey,
    globalShortcut,
    customPaths,
    toolOverrides,
    launchAtStartup,
    launchSilently,
  }: AppSettings) =>
    invoke<void>('save_settings', {
      modifierKey,
      globalShortcut,
      customPaths,
      toolOverrides,
      launchAtStartup,
      launchSilently,
    }),
  testGlobalShortcut: (shortcut: string) =>
    invoke<void>('test_global_shortcut', { shortcut }),
  getFileManagerMenuStatus: () =>
    invoke<FileManagerMenuStatus>('get_file_manager_menu_status'),
  setFileManagerMenuEnabled: (enabled: boolean) =>
    invoke<FileManagerMenuStatus>('set_file_manager_menu_enabled', { enabled }),
  checkActionDependencies: (actionId?: string) => invoke<Record<string, ToolStatus>>('check_action_dependencies', { actionId }),
  readActionPack: (clipboard: boolean) => invoke<string | null>('read_action_pack', { clipboard }),
  previewActionPack: (document: string) => invoke<PackPreview>('preview_action_pack', { document }),
  importActionPack: (document: string, collision: PackCollision, revision: string) => invoke<string[]>('import_action_pack', { document, collision, revision }),
  exportActionPack: (id: string | null, clipboard: boolean) => invoke<boolean>('export_action_pack', { id, clipboard }),
  globalDragSupported: () => invoke<boolean>('global_drag_supported'),
  toggleGlobalDrag: () => invoke<void>('toggle_global_drag'),
  closeDragWheel: (session: number) => invoke<void>('close_drag_wheel', { session }),
  prepareWheelConsent: (session: number | null) => invoke<void>('prepare_wheel_consent', { session }),
  getManagedToolsStatus: (tool?: string) => invoke<ManagedToolInfo[]>('get_managed_tools_status', { tool }),
  installManagedTool: (tool: string, requestId: string, progress: Channel<ToolDownloadProgress>) =>
    invoke<ManagedToolInfo>('install_managed_tool', { tool, requestId, progress }),
  uninstallManagedTool: (tool: string) => invoke<ManagedToolInfo>('uninstall_managed_tool', { tool }),
  cancelManagedToolDownload: (tool: string, requestId: string) =>
    invoke<void>('cancel_managed_tool_download', { tool, requestId }),
};

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
