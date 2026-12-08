import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, safeStorage, session, shell } from 'electron';
import type { Receipt, Request } from '@resmap/crypto';
import { CHANNELS, type ReceiptView, type Result, type Status } from '../shared/api.ts';
import { answer } from './answer.ts';
import { login as nativeLogin } from '@resmap/native-login';
import { ConfigFile, configFrom, configFromEnv, type OwnerConfig } from './config.ts';
import { enrol } from './enrol.ts';
import { fetchInbox } from './inbox.ts';
import { KeyStore } from './keys.ts';
import { ReceiptStore } from './receipts.ts';

/**
 * The owner client's main process (SPEC C8, ADR 0022 decision 4): it holds the key, does
 * all cryptography and every network call. The window only shows what this process
 * answers on the channels in shared/api.ts.
 */

const here = fileURLToPath(new URL('.', import.meta.url));

// Tests run the app against a throwaway data folder (keys, configuration)
if (process.env.RESMAP_OWNER_DATA_DIR) app.setPath('userData', process.env.RESMAP_OWNER_DATA_DIR);

/** Development: .env through the environment; packaged: owner-config.json in user data. */
function loadConfig(): { config: OwnerConfig | null; error: string | null } {
  try {
    if (process.env.AGGREGATOR_LIST) return { config: configFromEnv(process.env), error: null };
    const file = join(app.getPath('userData'), 'owner-config.json');
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return { config: configFrom(ConfigFile.parse(json)), error: null };
  } catch (err) {
    return { config: null, error: `No usable configuration: ${String(err)}` };
  }
}

const { config, error: configError } = loadConfig();
const keys = new KeyStore(join(app.getPath('userData'), 'keys'), safeStorage);
const receipts = new ReceiptStore(join(app.getPath('userData'), 'receipts'));
/** Signed in as an organisation: the owner client's login requires the claim (ADR 0022) */
interface Session {
  organisation: string;
  name: string;
  accessToken(): Promise<string>;
}
let signedIn: Session | null = null;

async function login(p: Parameters<typeof nativeLogin>[0]): Promise<Session> {
  const s = await nativeLogin(p);
  const organisation = s.claims.organisation;
  if (typeof organisation !== 'string' || !organisation)
    throw new Error('this login belongs to no organisation');
  return { organisation, name: s.name, accessToken: () => s.accessToken() };
}
/** Requests that passed every check at the last listing: the only ones answer() takes */
let answerable = new Map<string, Request>();

const receiptView = (r: Receipt): ReceiptView => ({
  requestId: r.request_id,
  party: r.party,
  submissionId: r.submission_id,
  receivedAt: r.received_at,
});

async function status(): Promise<Status> {
  let certificate: Status['certificate'] = null;
  if (signedIn) {
    const { key, certificate: c } = await keys.load(signedIn.organisation);
    if (c && c.owner_kid === key.kid) certificate = { validUntil: c.valid_until, kid: c.owner_kid };
  }
  return {
    configError,
    signedIn: signedIn && { organisation: signedIn.organisation, name: signedIn.name },
    certificate,
  };
}

const failure = (err: unknown): Result<never> => ({
  ok: false,
  error: err instanceof Error ? err.message : String(err),
});

ipcMain.handle(CHANNELS.status, () => status());

ipcMain.handle(CHANNELS.login, async (): Promise<Result<Status>> => {
  if (!config) return { ok: false, error: configError ?? 'not configured' };
  try {
    signedIn = await login({
      issuer: config.issuer,
      clientId: config.clientId,
      // The system browser, never a window of ours: the app does not see the password.
      // End-to-end tests set RESMAP_OWNER_BROWSER=print and sign in with their own browser.
      openBrowser: (url) =>
        process.env.RESMAP_OWNER_BROWSER === 'print'
          ? Promise.resolve(void console.log(`OPEN_BROWSER ${url}`))
          : shell.openExternal(url),
    });
    return { ok: true, value: await status() };
  } catch (err) {
    return failure(err);
  }
});

ipcMain.handle(CHANNELS.enrol, async (_e, code: unknown): Promise<Result<Status>> => {
  if (!config || !signedIn) return { ok: false, error: 'Sign in first.' };
  if (typeof code !== 'string' || code.length > 100) return { ok: false, error: 'No code given.' };
  try {
    const r = await enrol({
      organisation: signedIn.organisation,
      typedCode: code,
      keys,
      bUrl: config.aggregatorUrls.B,
      list: config.list,
    });
    return r.ok ? { ok: true, value: await status() } : r;
  } catch (err) {
    return failure(err);
  }
});

ipcMain.handle(CHANNELS.listRequests, async () => {
  if (!config || !signedIn) return { ok: false, error: 'Sign in first.' };
  try {
    const checked = await fetchInbox({
      config,
      accessToken: await signedIn.accessToken(),
      now: new Date(),
    });
    answerable = new Map(
      checked.flatMap((c) => (c.request && c.item.open ? [[c.item.requestId, c.request]] : [])),
    );
    return { ok: true, value: checked.map((c) => c.item) };
  } catch (err) {
    return failure(err);
  }
});

ipcMain.handle(CHANNELS.answer, async (_e, requestId: unknown, value: unknown) => {
  if (!config || !signedIn) return { ok: false, error: 'Sign in first.' };
  if (typeof requestId !== 'string' || typeof value !== 'string' || value.length > 40)
    return { ok: false, error: 'No answer given.' };
  const request = answerable.get(requestId);
  if (!request) return { ok: false, error: 'This request cannot be answered (refused or closed).' };
  try {
    const r = await answer({
      request,
      typedValue: value,
      organisation: signedIn.organisation,
      keys,
      config,
      now: () => new Date(),
    });
    if (r.receipts.length > 0) await receipts.add(signedIn.organisation, r.receipts);
    return r.ok ? { ok: true, value: r.receipts.map(receiptView) } : { ok: false, error: r.error };
  } catch (err) {
    return failure(err);
  }
});

ipcMain.handle(CHANNELS.receipts, async () =>
  signedIn ? (await receipts.list(signedIn.organisation)).map(receiptView) : [],
);

/** Every window: no new windows, no navigation away, no permissions (camera, location...) */
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (url !== contents.getURL()) event.preventDefault();
  });
});

function createWindow(): void {
  const win = new BrowserWindow({
    width: 980,
    height: 720,
    title: 'Resilience Map: answer a request',
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(here, '../renderer/index.html'));
}

void app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
