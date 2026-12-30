# SPEC_SYNC.md — Drive 동기화 · OAuth · 로컬 폴백 명세

## 1. 보안 및 역할 분리
- **사이트 접속 통제:** `novel.gddbook.co.kr` 접근 제어 및 PWA 자산(`manifest.webmanifest`, `icon-192.png`, `icon-512.png`) Bypass는 Cloudflare Zero Trust가 담당한다.
- **앱 내 Google OAuth 목적:** 오직 로그인한 사용자의 Google Drive 파일 읽기/쓰기 권한(`https://www.googleapis.com/auth/drive.file`) 확보용으로만 사용한다. 도메인(`hd`) 차단 로직은 중복 구현하지 않는다.

## 2. Google OAuth 토큰 처리 (`src/auth/driveAuth.ts`)
- **방식:** Google Identity Services (GIS) Token Client 사용.
- **스코프:** `https://www.googleapis.com/auth/drive.file` 단일 스코프만 요청한다.
- **만료 및 재인증:**
  - 액세스 토큰 만료 시 자동 팝업을 띄우지 않고 상태를 `토큰 만료(재연결 필요)`로 표시한다.
  - 사용자가 동기화 배지 또는 재연결 버튼을 누를 때만 토큰을 다시 요청한다.
- **로그아웃:** 메모리 내 액세스 토큰을 즉시 파기하고 `driveSync` 타이머/요청을 모두 중단한다.

## 3. Drive JSON 파일 식별 (`src/sync/driveSync.ts`)
- **저장 폴더 및 파일명:** 내 드라이브의 `GITDEULDA_NOVEL` 폴더 아래 프로젝트 제목 기반 `<제목>.json`(기본값 `무제 프로젝트.json`)으로 저장한다.
- **중복 생성 방지(파일 ID 캐싱):**
  - 최초 조회·생성 성공 시 `fileId`를 `localStorage`의 별도 메타 키(`novel_sync_meta`)에 저장한다.
  - 이후에는 파일명 검색보다 캐시된 `fileId`로 직접 조회(`GET /drive/v3/files/{fileId}`)를 우선한다.
  - 캐시된 `fileId`가 삭제/404일 때만 폴더 내 목록을 재검색하고, 없을 때만 새 파일을 생성한다.
- **빈 덮어쓰기 금지:**
  - 최초 연결 시 로컬 데이터는 비어 있고 원격 파일에 데이터가 있으면 **원격 데이터를 먼저 불러온다**.
  - 로컬 데이터가 있을 때는 강제 덮어쓰기 없이 충돌 검사(`modifiedTime` 비교)를 거쳐 업로드한다.

## 4. 실시간 저장 및 충돌 정책 (`src/sync/driveSync.ts`)
- **저장 주기:** 편집 변경 후 **2초(`DEBOUNCE_MS = 2000`) 디바운스** 적용. 연속 입력 중에는 직전 타이머를 취소한다.
- **충돌 감지:**
  - 업로드 직전 원격 파일의 `modifiedTime`을 확인해 마지막으로 동기화한 `lastSyncedModifiedTime`과 비교한다.
  - 다르면 자동 덮어쓰기를 중단하고 상태를 **`충돌(conflict)`**로 전환한다.
- **충돌 시 사용자 선택 (3가지 중 택 1):**
  1. **원격 불러오기:** Drive 최신본을 로컬에 적용.
  2. **로컬로 덮어쓰기:** 현재 화면 내용을 Drive에 강제 업로드하고 `lastSyncedModifiedTime` 갱신.
  3. **사본 저장:** 현재 로컬 내용을 `GITDEULDA_NOVEL` 폴더에 `novel-workbench-conflict-YYYYMMDD-HHmm.json`으로 별도 저장한 뒤 원격본 로드.
- **오프라인 및 오류 처리:**
  - `401` 인증 만료 시에만 `expired`(재연결 필요)로 전환한다.
  - 네트워크 단절 및 기타 일시적 API 오류 시 실패를 삼키지 않고 `offline` 배지를 표시하며, 재연결 시 즉시 저장을 재시도하지 않고 다음 편집 또는 수동 동기화 시 충돌 검사를 거친다.

## 5. 로그아웃 시 로컬 JSON 폴백 (`src/storage/localFallback.ts`)
우선순위는 아래 3단계를 따른다.
1. **지정 로컬 JSON 핸들:** File System Access API(`showOpenFilePicker`로 사용자가 선택한 파일 핸들)가 저장되어 있으면 `queryPermission` 확인 후 읽기. 권한이 없으면 버튼 클릭 시 `requestPermission`으로 재승인.
2. **기본 정적 JSON:** 로컬 핸들이 없거나 미지원 환경(일부 모바일/웹뷰)이면 `./novel-default.json` 로드 시도(404 시 다음 단계로 이동).
3. **백지 시작:** 위 둘 다 없으면 기존 `localStorage` 원고를 덮어쓰지 않은 채 빈 워크벤치 상태로 시작.

## 6. 상태 배지 규격 (`src/ui/syncBar.ts`)
- `local` : 로그아웃 (로컬 모드)
- `syncing` : 저장 중…
- `synced` : 동기화됨 (마지막 시각 표시)
- `offline` : 오프라인 (로컬 유지 중)
- `conflict` : 충돌 감지 (선택 필요)
- `expired` : 재연결 필요
