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
  setPath: (filename: string) => void;
  destroy: () => void;
}

const STATUS_LABELS: Record<SyncStatus, string> = {
  local: '',
  syncing: '저장 중…',
  synced: '동기화됨',
  offline: '오프라인 (로컬 유지 중)',
  conflict: '충돌 감지 (선택 필요)',
  expired: '재연결 필요',
};

const REFRESH_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;
const RED_DOT_SVG = `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill="currentColor"/></svg>`;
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
  dot.className = 'nw-sync-icon';
  dot.dataset.state = 'local';
  dot.innerHTML = RED_DOT_SVG;

  const text = document.createElement('span');
  text.textContent = '';

  let currentPath = 'novel-workbench.json';
  badge.title = `동기화 경로: 내 드라이브 / GITDEULDA_NOVEL / ${currentPath}`;
  badge.append(dot, text);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nw-sync-btn';

  const setPath = (filename: string) => {
    currentPath = filename;
    badge.title = `동기화 경로: 내 드라이브 / GITDEULDA_NOVEL / ${currentPath}`;
  };

  const setStatus = (status: SyncStatus, label?: string) => {
    dot.dataset.state = status;
    dot.innerHTML = status === 'local' ? RED_DOT_SVG : REFRESH_ICON_SVG;
    if (label) {
      text.textContent = label;
      return;
    }
    if (status === 'local') {
      text.textContent = '';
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
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'auth_timeout') {
        setStatus('expired', '로그인 시간 초과 · 다시 시도');
      } else {
        setStatus('expired', '연결 실패 · 다시 시도');
      }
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
  const guideBtn = container.querySelector('#btnOpenGuide');
  if (guideBtn && guideBtn.parentElement === container) {
    guideBtn.insertAdjacentElement('afterend', bar);
  } else {
    container.appendChild(bar);
  }

  return {
    setStatus,
    setPath,
    destroy: () => {
      unsubscribe();
      bar.remove();
    },
  };
}
