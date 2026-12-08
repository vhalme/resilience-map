/**
 * What the window may ask the main process (ADR 0022 decision 4), as types only. The
 * window gets these answers and nothing else: no key, no share, no token, no network.
 */
export interface Status {
  /** The configuration could not be read: nothing else works */
  configError: string | null;
  signedIn: { organisation: string; name: string } | null;
  /** B's certificate for this organisation's key, if enrolled */
  certificate: { validUntil: string; kid: string } | null;
}

/** A request as the window shows it, after the main process checked it (PROTOCOL.md 5.1) */
export interface InboxItem {
  requestId: string;
  question: string;
  unit: string;
  maxValue: string;
  /** decimals the answer may have (from the request's scale) */
  decimals: number;
  kMin: string;
  legalBasis: string;
  /** the ministry, as named by the key this app pins */
  issuer: string;
  issuedAt: string;
  deadline: string;
  open: boolean;
  /** why it may not be answered; null when every check passed */
  refused: string | null;
}

/** A receipt as the window shows it: which aggregator, for which answer, when */
export interface ReceiptView {
  requestId: string;
  party: 'A' | 'B';
  submissionId: string;
  receivedAt: string;
}

export type Result<T = null> = { ok: true; value: T } | { ok: false; error: string };

export interface OwnerApi {
  status(): Promise<Status>;
  login(): Promise<Result<Status>>;
  enrol(code: string): Promise<Result<Status>>;
  listRequests(): Promise<Result<InboxItem[]>>;
  /** Splits, encrypts, signs and sends in the main process; only receipts come back */
  answer(requestId: string, value: string): Promise<Result<ReceiptView[]>>;
  receipts(): Promise<ReceiptView[]>;
}

/** The channel names, shared by preload and main so they cannot drift apart */
export const CHANNELS = {
  status: 'owner:status',
  login: 'owner:login',
  enrol: 'owner:enrol',
  listRequests: 'owner:list-requests',
  answer: 'owner:answer',
  receipts: 'owner:receipts',
} as const;
