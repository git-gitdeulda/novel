import {
  isDriveAuthenticated,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  subscribeDriveAuth,
} from '../auth/driveAuth';
import { stopSyncOnLogout } from '../storage/localFallback';
import type { SyncStatus } from '../sync/driveSync';

export interface SyncBarController {
  setStatus: (status: SyncStatus, label?: string) => void;
  destroy: () => void;
}

const STATUS_LABELS: Record<SyncStatus, string> = {
  local: '로그아웃 (로컬 모드)',
  syncing: '저장 중…',
  synced: '동기화됨',
  offline: '오프라인 (로컬 유지 중)',
  conflict: '충돌 감지 (선택 필요)',
  expired: '재연결 필요',
};

function formatTimeHHmm(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function mountSyncBar(container: HTMLElement): SyncBarController {
  const bar = document.createElement('div');
  bar.className = 'nw-sync-bar';

  const badge = document.createElement('span');
  badge.className = 'nw-sync-badge';

  const dot = document.createElement('span');
  dot.className = 'nw-sync-dot';
  dot.dataset.state = 'local';

  const text = document.createElement('span');
  text.textContent = STATUS_LABELS.local;

  badge.append(dot, text);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nw-sync-btn';

  const setStatus = (status: SyncStatus, label?: string) => {
    dot.dataset.state = status;
    if (label) {
      text.textContent = label;
      return;
    }
    text.textContent = status === 'synced' ? `${STATUS_LABELS.synced} (${formatTimeHHmm()})` : STATUS_LABELS[status];
  };

  const handleAuthAction = async () => {
    if (isDriveAuthenticated()) {
      stopSyncOnLogout();
      signOutGoogleDrive();
      return;
    }
    try {
      setStatus('syncing', '연결 중…');
      await signInWithGoogleDrive();
      setStatus('synced');
    } catch {
      setStatus('expired');
    }
  };

  button.addEventListener('click', handleAuthAction);
  badge.addEventListener('click', () => {
    if (dot.dataset.state === 'expired') {
      void handleAuthAction();
    }
  });

  const unsubscribe = subscribeDriveAuth((state) => {
    if (state.expired) {
      button.textContent = '재연결';
      setStatus('expired');
      return;
    }
    const authed = Boolean(state.accessToken);
    button.textContent = authed ? '로그아웃' : 'Drive 로그인';
    if (!authed) {
      setStatus('local');
    }
  });

  bar.append(badge, button);
  container.appendChild(bar);

  return {
    setStatus,
    destroy: () => {
      unsubscribe();
      bar.remove();
    },
  };
}
