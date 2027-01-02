import { isDriveAuthenticated, subscribeDriveAuth } from '../auth/driveAuth';
import { readPlotState, writePlotState } from '../state/plotStore';
import {
  deleteDriveFile,
  getSyncFilename,
  listDriveFiles,
  selectDriveFile,
  type DriveFileMeta,
} from '../sync/driveSync';

const LONG_PRESS_MS = 2000;
const MOVE_CANCEL_THRESHOLD_PX = 10;

export interface DriveFilesPanelController {
  refresh: () => Promise<void>;
  destroy: () => void;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min}`;
}

export function mountDriveFilesPanel(container: HTMLElement = document.body): DriveFilesPanelController {
  const root = document.createElement('div');
  root.className = 'nw-drive-panel-root';
  root.hidden = !isDriveAuthenticated();

  const drawer = document.createElement('aside');
  drawer.className = 'nw-drive-panel-drawer';

  const header = document.createElement('div');
  header.className = 'nw-drive-panel-header';

  const title = document.createElement('span');
  title.className = 'nw-drive-panel-title';
  title.textContent = 'Drive 작업 파일';

  const actions = document.createElement('div');
  actions.className = 'nw-drive-panel-actions';

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'nw-drive-panel-icon-btn';
  refreshBtn.textContent = '↻';
  refreshBtn.title = '새로고침';

  actions.append(refreshBtn);
  header.append(title, actions);

  const list = document.createElement('div');
  list.className = 'nw-drive-panel-list';

  drawer.append(header, list);
  root.append(drawer);
  container.appendChild(root);

  let isLoading = false;

  const renderFiles = (files: DriveFileMeta[]) => {
    list.innerHTML = '';
    const activeName = getSyncFilename(readPlotState());

    if (files.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nw-drive-panel-empty';
      empty.textContent = '저장된 파일이 없습니다.';
      list.appendChild(empty);
      return;
    }

    for (const file of files) {
      const displayName = file.name.replace(/\.json$/i, '');
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'nw-drive-panel-item';
      item.title = '클릭/탭하여 열기 · 2초 꾹 눌러 삭제';
      if (file.name === activeName) {
        item.classList.add('is-active');
      }

      const nameEl = document.createElement('span');
      nameEl.className = 'nw-drive-panel-item-name';
      nameEl.textContent = (file.name === activeName ? '● ' : '') + displayName;

      const timeEl = document.createElement('span');
      timeEl.className = 'nw-drive-panel-item-time';
      timeEl.textContent = formatDateTime(file.modifiedTime);

      const infoEl = document.createElement('div');
      infoEl.className = 'nw-drive-panel-item-info';
      infoEl.append(nameEl, timeEl);

      const openFileBtn = document.createElement('button');
      openFileBtn.type = 'button';
      openFileBtn.className = 'nw-drive-panel-icon-btn';
      openFileBtn.textContent = '⬇';
      openFileBtn.title = 'JSON 파일로 열기/저장';
      openFileBtn.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
      });
      openFileBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        try {
          const data = file.name === activeName ? readPlotState() : await selectDriveFile(file.id);
          const blob = new Blob([JSON.stringify(data || {}, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = file.name.endsWith('.json') ? file.name : `${file.name}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {
          alert('파일을 여는 중 오류가 발생했습니다.');
        }
      });

      let pressTimer: number | null = null;
      let startX = 0;
      let startY = 0;
      let longPressTriggered = false;

      const cancelLongPress = () => {
        if (pressTimer !== null) {
          window.clearTimeout(pressTimer);
          pressTimer = null;
        }
        item.classList.remove('is-pressing');
      };

      item.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
      });

      item.addEventListener('pointerdown', (ev) => {
        if (isLoading) return;
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        if (openFileBtn.contains(ev.target as Node)) return;

        cancelLongPress();
        longPressTriggered = false;
        startX = ev.clientX;
        startY = ev.clientY;
        item.classList.add('is-pressing');

        pressTimer = window.setTimeout(async () => {
          pressTimer = null;
          item.classList.remove('is-pressing');
          longPressTriggered = true;
          try {
            navigator.vibrate?.(40);
          } catch {
            // ignore vibration errors
          }

          const ok = confirm(`"${displayName}" 파일을 Google Drive에서 삭제할까요?\n삭제한 파일은 복구할 수 없습니다.`);
          if (!ok) return;

          isLoading = true;
          item.disabled = true;
          try {
            await deleteDriveFile(file.id);
            await refresh();
          } catch {
            alert('Drive 파일을 삭제하는 중 오류가 발생했습니다.');
            item.disabled = false;
          } finally {
            isLoading = false;
          }
        }, LONG_PRESS_MS);
      });

      item.addEventListener('pointermove', (ev) => {
        if (pressTimer === null) return;
        if (
          Math.abs(ev.clientX - startX) > MOVE_CANCEL_THRESHOLD_PX ||
          Math.abs(ev.clientY - startY) > MOVE_CANCEL_THRESHOLD_PX
        ) {
          cancelLongPress();
        }
      });

      item.addEventListener('pointerup', cancelLongPress);
      item.addEventListener('pointercancel', cancelLongPress);
      item.addEventListener('pointerleave', cancelLongPress);

      item.append(infoEl, openFileBtn);
      item.addEventListener('click', async () => {
        if (longPressTriggered) {
          longPressTriggered = false;
          return;
        }
        if (isLoading) return;
        isLoading = true;
        item.disabled = true;
        try {
          const data = await selectDriveFile(file.id);
          if (data && Object.keys(data).length > 0) {
            writePlotState(data);
            window.location.reload();
            return;
          }
          alert('선택한 Drive 파일이 비어 있어 불러올 수 없습니다.');
        } catch {
          alert('Drive 파일을 불러오는 중 오류가 발생했습니다.');
        } finally {
          item.disabled = false;
          isLoading = false;
        }
      });

      list.appendChild(item);
    }
  };

  const refresh = async () => {
    if (!isDriveAuthenticated()) return;
    list.innerHTML = '<div class="nw-drive-panel-empty">불러오는 중…</div>';
    try {
      const files = await listDriveFiles();
      renderFiles(files);
    } catch {
      list.innerHTML = '<div class="nw-drive-panel-empty">파일 목록을 불러오지 못했습니다.</div>';
    }
  };

  refreshBtn.addEventListener('click', () => void refresh());

  if (isDriveAuthenticated()) {
    void refresh();
  }

  const unsubscribe = subscribeDriveAuth((state) => {
    const authed = Boolean(state.accessToken) && !state.expired;
    root.hidden = !authed;
    if (authed) {
      void refresh();
    }
  });

  return {
    refresh,
    destroy: () => {
      unsubscribe();
      root.remove();
    },
  };
}
