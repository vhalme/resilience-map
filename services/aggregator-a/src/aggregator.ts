import { createHash } from 'node:crypto';
import {
  acceptSubmission,
  canonical,
  checkRequestForAggregator,
  deriveKAB,
  fromB64url,
  fromBytes8,
  kidOf,
  makeResult,
  open,
  P,
  SHARE_INFO,
  shareAad,
  signReceipt,
  verifyRequest,
  type Invitation,
  type Party,
  type Receipt,
  type RejectCode,
  type Request,
  type RequestCode,
  type Result,
  type Submission,
} from '@resmap/crypto';
import type { AggregatorConfig } from './config.ts';
import type { Store, StoredSubmission } from './store.ts';

/**
 * Aggregator A's side of the protocol (PROTOCOL.md 5.2, 5.4): which requests it takes,
 * which submissions it accepts, and the result it computes after the deadline. The checks
 * themselves are @resmap/crypto's, the same functions the test vectors pin; this class adds
 * the clock, the storage and the order of events.
 *
 * It never logs or returns a share, a ciphertext or a value: only ids and codes.
 */

export interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export type SubmitOutcome = { ok: true; receipt: Receipt } | { ok: false; code: RejectCode };
export type ConsiderOutcome = 'taken' | 'known' | RequestCode;

export class Aggregator {
  /** Refusals are kept in memory only, so a restart with new keys reconsiders them. */
  private readonly refused = new Map<string, RequestCode>();
  private readonly deps: { config: AggregatorConfig; store: Store; now: () => Date; log: Logger };

  constructor(deps: { config: AggregatorConfig; store: Store; now: () => Date; log: Logger }) {
    this.deps = deps;
  }

  get party(): Party {
    return this.deps.config.party;
  }

  /** PROTOCOL.md 5.2: takes a request if its issuer, aggregators and invitation check out. */
  async consider(request: Request, invitation: Invitation): Promise<ConsiderOutcome> {
    const { config, store, log, now } = this.deps;
    const id = request.request_id;
    // By content, not id: a bad copy seen first must not block the genuine request
    const seen = createHash('sha256').update(canonical({ request, invitation })).digest('hex');
    const refusal = this.refused.get(seen);
    if (refusal) return refusal;
    if (await store.getRequest(id)) return 'known';

    const pubs = [...config.governmentPubs.values()];
    const check = checkRequestForAggregator(request, invitation, pubs, config.list);
    if (!check.ok) {
      this.refused.set(seen, check.code);
      log.warn({ request_id: id, code: check.code }, 'request not taken');
      return check.code;
    }
    const pub = pubs.find((k) => verifyRequest(request, k))!;
    await store.takeRequest({ request, invitation, governmentKid: kidOf(pub), takenAt: now() });
    log.info(
      { request_id: id, deadline: request.deadline, invited: invitation.owner_ids.length },
      'request taken',
    );
    return 'taken';
  }

  /** PROTOCOL.md 5.4: checks a submission, stores its ciphertext, returns a signed receipt. */
  async submit(s: Submission): Promise<SubmitOutcome> {
    const { config, store, now } = this.deps;
    const receivedAt = now();
    const taken = await store.getRequest(s.request_id);
    const governmentPub = taken && config.governmentPubs.get(taken.governmentKid);
    if (!taken || !governmentPub) return { ok: false, code: 'unknown_request' };

    const accepted = await acceptSubmission(s, {
      party: config.party,
      request: taken.request,
      invitation: taken.invitation,
      governmentPub,
      certificationPub: fromB64url(config.list.certification.pub),
      hpkePrivate: config.hpkePrivate,
      receivedAt,
    });
    if (!accepted.ok) return accepted;

    const stored = await store.storeSubmission(s.request_id, {
      ownerId: s.owner_id,
      submissionId: s.submission_id,
      enc: s.enc,
      ct: s.ct,
      receivedAt,
    });
    // Closed early: past the deadline by the time it reached storage
    if (stored === 'closed') return { ok: false, code: 'late' };
    return {
      ok: true,
      receipt: signReceipt(
        {
          submission_id: s.submission_id,
          request_id: s.request_id,
          party: config.party,
          received_at: receivedAt.toISOString(),
        },
        config.signing,
      ),
    };
  }

  /**
   * After the deadline: decrypts and sums the stored shares, signs the result and deletes
   * the shares (PROTOCOL.md 5.4). One failing request does not hold up the others.
   */
  async closeDue(): Promise<Result[]> {
    const { store, now, log } = this.deps;
    const results: Result[] = [];
    for (const id of await store.dueRequests(now())) {
      try {
        const result = await store.closeRequest(id, (subs) => this.compute(id, subs), now());
        if (result) {
          results.push(result);
          log.info({ request_id: id, count: result.count }, 'result computed, shares deleted');
        }
      } catch (err) {
        log.error({ request_id: id, err: String(err) }, 'result not computed; will retry');
      }
    }
    return results;
  }

  unpostedResults(): Promise<Result[]> {
    return this.deps.store.unpostedResults();
  }

  markPosted(requestId: string): Promise<void> {
    return this.deps.store.markPosted(requestId, this.deps.now());
  }

  private async compute(requestId: string, subs: StoredSubmission[]): Promise<Result> {
    const { config, now } = this.deps;
    const latest = [];
    for (const s of subs) {
      const header = {
        request_id: requestId,
        owner_id: s.ownerId,
        party: config.party,
        submission_id: s.submissionId,
      };
      // Checked on arrival with the same key; a failure here means the stored row changed
      const plain = await open({
        recipientPrivate: config.hpkePrivate,
        enc: fromB64url(s.enc),
        info: SHARE_INFO,
        aad: shareAad(header),
        ct: fromB64url(s.ct),
      });
      const share = fromBytes8(plain);
      if (share >= P) throw new Error('stored share outside the field');
      latest.push({ ownerId: s.ownerId, submissionId: s.submissionId, share });
    }
    const other: Party = config.party === 'A' ? 'B' : 'A';
    const kAB = deriveKAB(
      config.peer.private,
      fromB64url(config.list.aggregators[other].peer_pub),
      requestId,
    );
    return makeResult({
      requestId,
      party: config.party,
      latest,
      kAB,
      computedAt: now().toISOString(),
      key: config.signing,
    });
  }
}
