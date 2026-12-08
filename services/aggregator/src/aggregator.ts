import { createHash } from 'node:crypto';
import {
  acceptSubmission,
  canonical,
  certify,
  checkRequestForAggregator,
  deriveKAB,
  enrolmentCodeHash,
  fromB64url,
  fromBytes8,
  kidOf,
  makeResult,
  open,
  P,
  SHARE_INFO,
  shareAad,
  signReceipt,
  verifyEnrolment,
  verifyRequest,
  type Certificate,
  type Enrolment,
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
import * as m from './telemetry/metrics.ts';
import type { Store, StoredSubmission } from './store.ts';

/**
 * An aggregator's side of the protocol (PROTOCOL.md 5.2-5.4): which requests it takes,
 * which submissions it accepts, the result it computes after the deadline, and for B, which
 * owners it certifies. The checks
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
export type EnrolOutcome =
  { ok: true; certificate: Certificate } | { ok: false; code: 'enrolment_refused' };

/** How long a certificate is valid (PROTOCOL.md 5.3) */
export const CERTIFICATE_DAYS = 365;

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

  /** B certifies owners; A holds no certification key (ADR 0020 decision 3). */
  get certifies(): boolean {
    return this.deps.config.certification !== undefined;
  }

  /**
   * PROTOCOL.md 5.3. The signature is checked before the code is touched, so a forged
   * enrolment cannot use up an owner's code. Every failure gives the same answer; the
   * reason goes to B's own log only.
   */
  async enrol(e: Enrolment): Promise<EnrolOutcome> {
    const { config, store, now, log } = this.deps;
    const refused = (reason: string): EnrolOutcome => {
      log.warn({ owner_id: e.owner_id, reason }, 'enrolment refused');
      m.enrolments.add(1, { outcome: 'refused' });
      return { ok: false, code: 'enrolment_refused' };
    };
    const key = config.certification;
    if (!key) return refused('this aggregator does not certify');
    if (!verifyEnrolment(e)) return refused('enrolment does not verify');
    const at = now();
    const certificate = await store.redeemEnrolmentCode(
      { codeHash: enrolmentCodeHash(e.code), ownerId: e.owner_id, at },
      () =>
        certify(
          {
            owner_id: e.owner_id,
            owner_pub: fromB64url(e.owner_pub),
            owner_kid: e.owner_kid,
            valid_from: at.toISOString(),
            valid_until: new Date(at.getTime() + CERTIFICATE_DAYS * 86_400_000).toISOString(),
          },
          key,
        ),
    );
    if (!certificate) return refused('no unused, unexpired code for this owner');
    log.info({ owner_id: e.owner_id, owner_kid: e.owner_kid }, 'owner certified');
    m.enrolments.add(1, { outcome: 'certified' });
    return { ok: true, certificate };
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
      m.requests.add(1, { party: config.party, outcome: check.code });
      return check.code;
    }
    const pub = pubs.find((k) => verifyRequest(request, k))!;
    await store.takeRequest({ request, invitation, governmentKid: kidOf(pub), takenAt: now() });
    m.requests.add(1, { party: config.party, outcome: 'taken' });
    log.info(
      { request_id: id, deadline: request.deadline, invited: invitation.owner_ids.length },
      'request taken',
    );
    return 'taken';
  }

  /** PROTOCOL.md 5.4: checks a submission, stores its ciphertext, returns a signed receipt. */
  async submit(s: Submission): Promise<SubmitOutcome> {
    const out = await this.check(s);
    m.submissions.add(1, {
      party: this.deps.config.party,
      outcome: out.ok ? 'accepted' : out.code,
    });
    return out;
  }

  private async check(s: Submission): Promise<SubmitOutcome> {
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
          m.results.add(1, { party: this.party, event: 'computed' });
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
    m.results.add(1, { party: this.party, event: 'posted' });
    return this.deps.store.markPosted(requestId, this.deps.now());
  }

  /** The API did not take a result this round (it is tried again next round). */
  resultRefused(): void {
    m.results.add(1, { party: this.party, event: 'refused' });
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
