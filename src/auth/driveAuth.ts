export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export interface DriveAuthState {
  accessToken: string | null;
  expiresAt: number | null;
  expired: boolean;
}

type TokenListener = (state: DriveAuthState) => void;

const listeners = new Set<TokenListener>();
let authState: DriveAuthState = {
  accessToken: null,
  expiresAt: null,
  expired: false,
};
let expiryTimer: number | null = null;

function clearExpiryTimer(): void {
  if (expiryTimer !== null) {
    window.clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener({ ...authState });
  }
}

export function getDriveAuthState(): DriveAuthState {
  if (authState.accessToken && authState.expiresAt && Date.now() >= authState.expiresAt) {
    clearExpiryTimer();
    authState = { accessToken: null, expiresAt: null, expired: true };
  }
  return { ...authState };
}

export function isDriveAuthenticated(): boolean {
  return Boolean(getDriveAuthState().accessToken);
}

export function subscribeDriveAuth(listener: TokenListener): () => void {
  listeners.add(listener);
  listener(getDriveAuthState());
  return () => listeners.delete(listener);
}

export function setDriveAccessToken(accessToken: string, expiresInSeconds = 3600): void {
  clearExpiryTimer();
  const expiresAt = Date.now() + expiresInSeconds * 1000;
  authState = {
    accessToken,
    expiresAt,
    expired: false,
  };
  expiryTimer = window.setTimeout(() => {
    authState = { accessToken: null, expiresAt: null, expired: true };
    notify();
  }, expiresInSeconds * 1000);
  notify();
}

export async function signInWithGoogleDrive(clientId?: string): Promise<DriveAuthState> {
  const googleObj = (window as unknown as {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
        };
      };
    };
  }).google;

  const resolvedClientId =
    clientId ||
    document.querySelector<HTMLMetaElement>('meta[name="google-drive-client-id"]')?.content ||
    '';

  if (!googleObj?.accounts?.oauth2 || !resolvedClientId) {
    throw new Error('Google Identity Services or Drive Client ID is not configured.');
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('auth_timeout'));
    }, 60_000);

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      fn();
    };

    const tokenClient = googleObj.accounts!.oauth2!.initTokenClient({
      client_id: resolvedClientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        finish(() => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error || 'Failed to obtain Drive access token.'));
            return;
          }
          setDriveAccessToken(resp.access_token, resp.expires_in ?? 3600);
          resolve(getDriveAuthState());
        });
      },
      error_callback: (err) => {
        finish(() => {
          reject(new Error(err.type || err.message || 'auth_cancelled'));
        });
      },
    });
    tokenClient.requestAccessToken({ prompt: '' });
  });
}

export function signOutGoogleDrive(): void {
  clearExpiryTimer();
  const token = authState.accessToken;
  authState = { accessToken: null, expiresAt: null, expired: false };
  notify();

  const googleObj = (window as unknown as {
    google?: { accounts?: { oauth2?: { revoke: (t: string, cb?: () => void) => void } } };
  }).google;
  if (token && googleObj?.accounts?.oauth2?.revoke) {
    googleObj.accounts.oauth2.revoke(token);
  }
}
