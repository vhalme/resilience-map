/**
 * What the window may ask the main process (ADR 0022 decision 4), as types only. The
 * window gets these answers and nothing else: no key, no share, no token, no network.
 * Step 4 adds the inbox, the answer and the receipts.
 */
export interface Status {
  /** The configuration could not be read: nothing else works */
  configError: string | null;
  signedIn: { organisation: string; name: string } | null;
  /** B's certificate for this organisation's key, if enrolled */
  certificate: { validUntil: string; kid: string } | null;
}

export type Result<T = null> = { ok: true; value: T } | { ok: false; error: string };

export interface OwnerApi {
  status(): Promise<Status>;
  login(): Promise<Result<Status>>;
  enrol(code: string): Promise<Result<Status>>;
}

/** The channel names, shared by preload and main so they cannot drift apart */
export const CHANNELS = {
  status: 'owner:status',
  login: 'owner:login',
  enrol: 'owner:enrol',
} as const;
