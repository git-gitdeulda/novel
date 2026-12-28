import { readPlotState, writePlotState, type PlotState } from '../state/plotStore';
import { cancelPendingDriveSync } from '../sync/driveSync';

export type FallbackSource = 'local-handle' | 'default-json' | 'blank';

export interface LocalFallbackResult {
  source: FallbackSource;
  data: PlotState | null;
  needsPermission?: boolean;
}

export function stopSyncOnLogout(): void {
  cancelPendingDriveSync();
}

export async function requestLocalHandlePermission(
  handle: FileSystemFileHandle,
): Promise<boolean> {
  const permHandle = handle as FileSystemFileHandle & {
    requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  };
  if (!permHandle.requestPermission) return false;
  const result = await permHandle.requestPermission({ mode: 'read' });
  return result === 'granted';
}

export async function loadLocalFallback(
  localFileHandle?: FileSystemFileHandle | null,
): Promise<LocalFallbackResult> {
  if (localFileHandle) {
    try {
      const permHandle = localFileHandle as FileSystemFileHandle & {
        queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
      };
      const perm = permHandle.queryPermission
        ? await permHandle.queryPermission({ mode: 'read' })
        : 'granted';

      if (perm !== 'granted') {
        return { source: 'local-handle', data: readPlotState(), needsPermission: true };
      }

      const file = await localFileHandle.getFile();
      const text = await file.text();
      if (text.trim()) {
        const parsed = JSON.parse(text) as PlotState;
        writePlotState(parsed);
        return { source: 'local-handle', data: parsed };
      }
    } catch {
      // fall through to default-json
    }
  }

  try {
    const res = await fetch('./novel-default.json');
    if (res.ok) {
      const parsed = (await res.json()) as PlotState;
      return { source: 'default-json', data: parsed };
    }
  } catch {
    // 404 or offline: fall through to blank
  }

  return { source: 'blank', data: readPlotState() };
}
