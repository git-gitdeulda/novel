import { isDriveAuthenticated, subscribeDriveAuth } from '../auth/driveAuth';
import { readPlotState, writePlotState } from '../state/plotStore';
import { getSyncFilename, listDriveFiles, selectDriveFile, type DriveFileMeta } from '../sync/driveSync';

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

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'nw-drive-panel-toggle';
  toggleBtn.textContent = 'Drive 작업 파일';
  toggleBtn.title = 'Google Drive 작업 파일 선택';

  const drawer = document.createElement('aside');
  drawer.className = 'nw-drive-panel-drawer';
  drawer.hidden = true;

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

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'nw-drive-panel-icon-btn';
  closeBtn.textContent = '✕';
  closeBtn.title = '닫기';

  actions.append(refreshBtn, closeBtn);
  header.append(title, actions);

  const list = document.createElement('div');
  list.className = 'nw-drive-panel-list';

  drawer.append(header, list);
  root.append(toggleBtn, drawer);
  container.appendChild(root);

  let isOpen = false;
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
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'nw-drive-panel-item';
      if (file.name === activeName) {
        item.classList.add('is-active');
      }

      const nameEl = document.createElement('span');
      nameEl.className = 'nw-drive-panel-item-name';
      nameEl.textContent = file.name.replace(/\.json$/i, '');

      const timeEl = document.createElement('span');
      timeEl.className = 'nw-drive-panel-item-time';
      timeEl.textContent = formatDateTime(file.modifiedTime);

      item.append(nameEl, timeEl);
      item.addEventListener('click', async () => {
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

  const setOpen = (open: boolean) => {
    isOpen = open;
    drawer.hidden = !open;
    toggleBtn.hidden = open;
    if (open) {
      void refresh();
    }
  };

  toggleBtn.addEventListener('click', () => setOpen(true));
  closeBtn.addEventListener('click', () => setOpen(false));
  refreshBtn.addEventListener('click', () => void refresh());

  const unsubscribe = subscribeDriveAuth((state) => {
    const authed = Boolean(state.accessToken) && !state.expired;
    root.hidden = !authed;
    if (!authed) {
      setOpen(false);
    } else if (isOpen) {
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
