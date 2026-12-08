import type { Certificate, Invitation, Request, Result } from '@resmap/crypto';

/**
 * An aggregator's storage (its own Postgres, ADR 0020 decision 2). The protocol core in
 * `aggregator.ts` uses only this interface; `postgres/store.ts` implements it, and the tests
 * run the same scenarios against an in-memory copy.
 *
 * What is stored for a submission is the HPKE ciphertext as the owner sent it, not the
 * decrypted share: a copy of this database alone reveals no share, and even a copy of both
 * aggregators' databases reveals no value without both HPKE private keys.
 */

export interface TakenRequest {
  request: Request;
  invitation: Invitation;
  /** kid of the served government key the request verified with */
  governmentKid: string;
  /** The result has been computed and the shares deleted */
  closed: boolean;
}

export interface StoredSubmission {
  ownerId: string;
  submissionId: string;
  enc: string;
  ct: string;
  receivedAt: Date;
}

export interface Store {
  getRequest(requestId: string): Promise<TakenRequest | undefined>;
  /** Idempotent: taking a request already taken changes nothing. */
  takeRequest(t: {
    request: Request;
    invitation: Invitation;
    governmentKid: string;
    takenAt: Date;
  }): Promise<void>;
  /**
   * Stores a submission, replacing any earlier one from the same owner for the request
   * (PROTOCOL.md 5.4). 'closed' if the result was already computed: nothing is stored.
   */
  storeSubmission(requestId: string, s: StoredSubmission): Promise<'stored' | 'closed'>;
  /** Taken requests whose deadline has passed and whose result is not computed yet */
  dueRequests(now: Date): Promise<string[]>;
  /**
   * Computes the result from the stored submissions, stores it and deletes the submissions,
   * all at once: a crash leaves either the shares or the result, never neither. null if the
   * request was already closed (by a concurrent call, for example).
   */
  closeRequest(
    requestId: string,
    compute: (submissions: StoredSubmission[]) => Promise<Result>,
    at: Date,
  ): Promise<Result | null>;
  /** Computed results the API has not acknowledged yet */
  unpostedResults(): Promise<Result[]>;
  markPosted(requestId: string, at: Date): Promise<void>;

  // ---- Enrolment (B only, PROTOCOL.md 5.3, ADR 0020 decision 3) ----------------------

  /** Stores a new one-time code, by its hash only. */
  issueEnrolmentCode(c: {
    codeHash: string;
    ownerId: string;
    issuedAt: Date;
    expiresAt: Date;
  }): Promise<void>;
  /**
   * Uses up the code if it exists for this owner, is unused and unexpired, and records the
   * certificate `certify` makes, all at once: a code is never used up without a
   * certificate, nor used twice. null if the code does not qualify.
   */
  redeemEnrolmentCode(
    c: { codeHash: string; ownerId: string; at: Date },
    certify: () => Certificate,
  ): Promise<Certificate | null>;
  /** Codes for the operator's overview: never the code itself, which is not stored. */
  listEnrolmentCodes(): Promise<
    { ownerId: string; issuedAt: Date; expiresAt: Date; usedAt: Date | null }[]
  >;
}
