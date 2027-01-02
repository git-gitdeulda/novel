import { getDriveAuthState } from '../auth/driveAuth';
import type { PlotState } from '../state/plotStore';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const DEFAULT_FILENAME = '무제 프로젝트.json';
const SYNC_META_KEY = 'novel_sync_meta';
const DEBOUNCE_MS = 2000;

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'conflict' | 'expired';

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
}

interface SyncMeta {
  fileId: string | null;
  lastSyncedModifiedTime: string | null;
}

let debounceTimer: number | null = null;
let activeAbortController: AbortController | null = null;
let pendingSaveTask: (() => Promise<void>) | null = null;
let saveQueue: Promise<unknown> = Promise.resolve();

function readSyncMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (!raw) return { fileId: null, lastSyncedModifiedTime: null };
    const parsed = JSON.parse(raw) as Partial<SyncMeta>;
    return {
      fileId: typeof parsed.fileId === 'string' ? parsed.fileId : null,
      lastSyncedModifiedTime:
        typeof parsed.lastSyncedModifiedTime === 'string' ? parsed.lastSyncedModifiedTime : null,
    };
  } catch {
    return { fileId: null, lastSyncedModifiedTime: null };
  }
}

function writeSyncMeta(meta: SyncMeta): void {
  try {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

function authHeaders(): HeadersInit {
  const { accessToken } = getDriveAuthState();
  if (!accessToken) throw new Error('Not authenticated with Google Drive.');
  return { Authorization: `Bearer ${accessToken}` };
}

function driveFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { ...init, cache: 'no-store' });
}

class DriveApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

function isNetworkError(err: unknown): boolean {
  return !navigator.onLine || err instanceof TypeError;
}

function isAuthExpiredError(err: unknown): boolean {
  return err instanceof DriveApiError && err.status === 401;
}

export function cancelPendingDriveSync(): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

export function getSyncFilename(state?: PlotState | null): string {
  const meta = state && typeof state.meta === 'object' && state.meta !== null
    ? (state.meta as Record<string, unknown>)
    : null;
  const rawTitle = typeof meta?.title === 'string' ? meta.title.trim() : '';
  if (!rawTitle) return DEFAULT_FILENAME;
  const safe = rawTitle.replace(/[\\/:*?"<>|]/g, '_').trim();
  return safe ? `${safe}.json` : DEFAULT_FILENAME;
}

const SYNC_FOLDER_NAME = 'GITDEULDA_NOVEL';

export async function findOrCreateDriveFolder(folderName = SYNC_FOLDER_NAME): Promise<string> {
  const query = encodeURIComponent(`name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const listRes = await driveFetch(`${DRIVE_API}?q=${query}&fields=files(id,name)&spaces=drive`, {
    headers: authHeaders(),
  });
  if (!listRes.ok) throw new Error(`Drive folder list failed: ${listRes.status}`);

  const listJson = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (listJson.files && listJson.files.length > 0) {
    return listJson.files[0].id;
  }

  const createRes = await driveFetch(`${DRIVE_API}?fields=id,name`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder' }),
  });
  if (!createRes.ok) throw new Error(`Drive folder create failed: ${createRes.status}`);
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function findOrCreateDriveFile(filename = DEFAULT_FILENAME): Promise<DriveFileMeta> {
  const meta = readSyncMeta();

  if (meta.fileId) {
    const directRes = await driveFetch(`${DRIVE_API}/${meta.fileId}?fields=id,name,modifiedTime,trashed`, {
      headers: authHeaders(),
    });
    if (directRes.ok) {
      const file = (await directRes.json()) as DriveFileMeta & { trashed?: boolean };
      if (!file.trashed) {
        if (file.name !== filename) {
          const renameRes = await driveFetch(`${DRIVE_API}/${file.id}?fields=id,name,modifiedTime`, {
            method: 'PATCH',
            headers: { ...authHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: filename }),
          });
          if (renameRes.ok) {
            const renamed = (await renameRes.json()) as DriveFileMeta;
            writeSyncMeta({
              fileId: renamed.id,
              lastSyncedModifiedTime: renamed.modifiedTime ?? meta.lastSyncedModifiedTime,
            });
            return renamed;
          }
        }
        return file;
      }
    }
    if (directRes.status !== 404 && directRes.ok === false) {
      throw new Error(`Drive lookup failed: ${directRes.status}`);
    }
  }

  const folderId = await findOrCreateDriveFolder();
  const listQuery = encodeURIComponent(`'${folderId}' in parents and trashed=false and mimeType='application/json'`);
  const listRes = await driveFetch(`${DRIVE_API}?q=${listQuery}&fields=files(id,name,modifiedTime)&spaces=drive`, {
    headers: authHeaders(),
  });
  if (!listRes.ok) throw new Error(`Drive list failed: ${listRes.status}`);

  const listJson = (await listRes.json()) as { files?: DriveFileMeta[] };
  const existingNames = new Set((listJson.files ?? []).map((f) => f.name));
  let targetName = filename;
  if (existingNames.has(targetName)) {
    const base = filename.endsWith('.json') ? filename.slice(0, -5) : filename;
    let idx = 1;
    while (existingNames.has(`${base} ${idx}.json`)) {
      idx += 1;
    }
    targetName = `${base} ${idx}.json`;
  }

  const createRes = await driveFetch(`${DRIVE_API}?fields=id,name,modifiedTime`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: targetName, mimeType: 'application/json', parents: [folderId] }),
  });
  if (!createRes.ok) throw new Error(`Drive create failed: ${createRes.status}`);

  const created = (await createRes.json()) as DriveFileMeta;
  writeSyncMeta({ fileId: created.id, lastSyncedModifiedTime: created.modifiedTime ?? null });
  return created;
}

export async function loadDriveJson(fileId?: string, filename = DEFAULT_FILENAME): Promise<{ data: PlotState | null; modifiedTime: string | null }> {
  const file = fileId ? { id: fileId } : await findOrCreateDriveFile(filename);
  const metaRes = await driveFetch(`${DRIVE_API}/${file.id}?fields=id,modifiedTime`, {
    headers: authHeaders(),
  });
  if (!metaRes.ok) throw new Error(`Drive metadata failed: ${metaRes.status}`);
  const remoteMeta = (await metaRes.json()) as DriveFileMeta;

  const contentRes = await driveFetch(`${DRIVE_API}/${file.id}?alt=media`, {
    headers: authHeaders(),
  });
  if (!contentRes.ok) throw new Error(`Drive download failed: ${contentRes.status}`);

  const text = await contentRes.text();
  const modifiedTime = remoteMeta.modifiedTime ?? null;
  writeSyncMeta({ fileId: file.id, lastSyncedModifiedTime: modifiedTime });

  if (!text.trim()) return { data: null, modifiedTime };
  return { data: JSON.parse(text) as PlotState, modifiedTime };
}

export async function deleteLegacyWorkbenchFiles(): Promise<void> {
  const folderId = await findOrCreateDriveFolder();
  const query = encodeURIComponent(
    `'${folderId}' in parents and trashed=false and name contains 'novel-workbench'`,
  );
  const res = await driveFetch(`${DRIVE_API}?q=${query}&fields=files(id,name)&spaces=drive`, {
    headers: authHeaders(),
  });
  if (!res.ok) return;
  const json = (await res.json()) as { files?: DriveFileMeta[] };
  const legacyFiles = (json.files ?? []).filter((f) => f.name.startsWith('novel-workbench'));
  if (legacyFiles.length === 0) return;

  const meta = readSyncMeta();
  const deletedIds = new Set<string>();
  for (const file of legacyFiles) {
    const delRes = await driveFetch(`${DRIVE_API}/${file.id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (delRes.ok || delRes.status === 404) {
      deletedIds.add(file.id);
    }
  }
  if (meta.fileId && deletedIds.has(meta.fileId)) {
    writeSyncMeta({ fileId: null, lastSyncedModifiedTime: null });
  }
}

export async function initialConnectSync(
  localState: PlotState | null,
  applyRemote: (data: PlotState) => void,
): Promise<SyncStatus> {
  await deleteLegacyWorkbenchFiles().catch(() => {});
  const meta = readSyncMeta();
  if (meta.fileId) {
    const checkRes = await driveFetch(`${DRIVE_API}/${meta.fileId}?fields=id,trashed`, {
      headers: authHeaders(),
    });
    if (checkRes.ok) {
      const remoteFile = (await checkRes.json()) as { id: string; trashed?: boolean };
      if (!remoteFile.trashed) {
        return 'synced';
      }
    }
    if (checkRes.status === 404 || checkRes.ok) {
      writeSyncMeta({ fileId: null, lastSyncedModifiedTime: null });
    }
  }
  const isLocalEmpty = !localState || Object.keys(localState).length === 0;
  if (!isLocalEmpty) {
    // 로그인 시 로컬 작업 내용이 있으면 기존 드라이브 파일과 충돌을 일으키거나 덮어쓰지 않고
    // 새로운 드라이브 파일로 저장한다.
    writeSyncMeta({ fileId: null, lastSyncedModifiedTime: null });
    const res = await saveDriveJsonNow(localState, { force: true });
    return res.status;
  }

  const { data: remoteData } = await loadDriveJson(undefined, getSyncFilename(localState));
  if (remoteData && Object.keys(remoteData).length > 0) {
    applyRemote(remoteData);
    return 'synced';
  }
  return 'synced';
}

export async function listDriveFiles(): Promise<DriveFileMeta[]> {
  const folderId = await findOrCreateDriveFolder();
  const query = encodeURIComponent(`'${folderId}' in parents and trashed=false and mimeType='application/json'`);
  const res = await driveFetch(
    `${DRIVE_API}?q=${query}&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size)&spaces=drive`,
    { headers: authHeaders() },
  );
  if (!res.ok) throw new Error(`Drive file list failed: ${res.status}`);
  const json = (await res.json()) as { files?: DriveFileMeta[] };
  return (json.files ?? []).filter((f) => f.size === undefined || Number(f.size) > 2);
}

export async function selectDriveFile(fileId: string): Promise<PlotState | null> {
  await flushPendingDriveSave();
  const { data } = await loadDriveJson(fileId);
  return data;
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  const res = await driveFetch(`${DRIVE_API}/${fileId}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok && res.status !== 404) {
    throw new DriveApiError(`Drive delete failed: ${res.status}`, res.status);
  }
  const meta = readSyncMeta();
  if (meta.fileId === fileId) {
    writeSyncMeta({ fileId: null, lastSyncedModifiedTime: null });
  }
}

export function saveDriveJsonNow(
  state: PlotState,
  options: { force?: boolean } = {},
): Promise<{ status: SyncStatus; modifiedTime: string | null }> {
  const run = saveQueue.catch(() => undefined).then(() => performSaveDriveJsonNow(state, options));
  saveQueue = run;
  return run;
}

async function performSaveDriveJsonNow(
  state: PlotState,
  options: { force?: boolean } = {},
): Promise<{ status: SyncStatus; modifiedTime: string | null }> {
  const file = await findOrCreateDriveFile(getSyncFilename(state));
  const meta = readSyncMeta();

  if (!options.force) {
    const metaRes = await driveFetch(`${DRIVE_API}/${file.id}?fields=id,modifiedTime`, {
      headers: authHeaders(),
    });
    if (!metaRes.ok) throw new DriveApiError(`Drive conflict check failed: ${metaRes.status}`, metaRes.status);
    const remoteMeta = (await metaRes.json()) as DriveFileMeta;

    if (
      meta.lastSyncedModifiedTime &&
      remoteMeta.modifiedTime &&
      remoteMeta.modifiedTime !== meta.lastSyncedModifiedTime
    ) {
      return { status: 'conflict', modifiedTime: remoteMeta.modifiedTime };
    }
  }

  activeAbortController = new AbortController();
  const uploadRes = await driveFetch(`${DRIVE_UPLOAD_API}/${file.id}?uploadType=media&fields=id,modifiedTime`, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
    signal: activeAbortController.signal,
  });
  activeAbortController = null;

  if (!uploadRes.ok) throw new DriveApiError(`Drive upload failed: ${uploadRes.status}`, uploadRes.status);

  const updated = (await uploadRes.json()) as DriveFileMeta;
  const modifiedTime = updated.modifiedTime ?? null;
  writeSyncMeta({ fileId: file.id, lastSyncedModifiedTime: modifiedTime });
  return { status: 'synced', modifiedTime };
}

export async function resolveConflictUseRemote(): Promise<PlotState | null> {
  const { data } = await loadDriveJson();
  return data;
}

export async function resolveConflictOverwriteRemote(state: PlotState): Promise<SyncStatus> {
  const res = await saveDriveJsonNow(state, { force: true });
  return res.status;
}

export async function resolveConflictSaveCopyAndLoadRemote(state: PlotState): Promise<PlotState | null> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const copyName = `novel-workbench-conflict-${stamp}.json`;

  const folderId = await findOrCreateDriveFolder();
  const createRes = await driveFetch(`${DRIVE_API}?fields=id`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: copyName, mimeType: 'application/json', parents: [folderId] }),
  });
  if (!createRes.ok) throw new Error(`Drive conflict copy create failed: ${createRes.status}`);
  const copyFile = (await createRes.json()) as { id: string };

  const uploadRes = await driveFetch(`${DRIVE_UPLOAD_API}/${copyFile.id}?uploadType=media`, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(state),
  });
  if (!uploadRes.ok) throw new Error(`Drive conflict copy upload failed: ${uploadRes.status}`);

  return resolveConflictUseRemote();
}

export async function flushPendingDriveSave(): Promise<void> {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
    const task = pendingSaveTask;
    pendingSaveTask = null;
    if (task) {
      await task();
    }
  }
  await saveQueue.catch(() => undefined);
}

export function scheduleDriveSave(
  getState: () => PlotState,
  onStatus?: (status: SyncStatus) => void,
): void {
  cancelPendingDriveSync();
  onStatus?.('syncing');

  const executeSave = async () => {
    try {
      const result = await saveDriveJsonNow(getState());
      onStatus?.(result.status);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isAuthExpiredError(err)) {
        onStatus?.('expired');
        return;
      }
      if (isNetworkError(err)) {
        onStatus?.('offline');
        return;
      }
      onStatus?.('offline');
    }
  };

  pendingSaveTask = executeSave;
  debounceTimer = window.setTimeout(async () => {
    debounceTimer = null;
    pendingSaveTask = null;
    await executeSave();
  }, DEBOUNCE_MS);
}
