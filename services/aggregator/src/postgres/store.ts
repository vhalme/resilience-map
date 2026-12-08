import type { Invitation, Request, Result } from '@resmap/crypto';
import type { Kysely } from 'kysely';
import type { Store, StoredSubmission } from '../store.ts';
import type { AggregatorDatabase } from './db.ts';

/**
 * The Store on Postgres. Submissions and closing serialise on the request's row: a
 * submission holds it FOR SHARE while it checks the request is open and stores; closing
 * holds it FOR UPDATE while it reads, sums and deletes. So no submission is stored after
 * the result was computed, and none is lost by being deleted unsummed.
 */
export function postgresStore(db: Kysely<AggregatorDatabase>): Store {
  return {
    async getRequest(requestId) {
      const row = await db
        .selectFrom('taken_request')
        .select(['request', 'invitation', 'government_kid', 'closed_at'])
        .where('request_id', '=', requestId)
        .executeTakeFirst();
      if (!row) return undefined;
      return {
        request: row.request as Request,
        invitation: row.invitation as Invitation,
        governmentKid: row.government_kid,
        closed: row.closed_at !== null,
      };
    },

    async takeRequest(t) {
      await db
        .insertInto('taken_request')
        .values({
          request_id: t.request.request_id,
          request: JSON.stringify(t.request),
          invitation: JSON.stringify(t.invitation),
          government_kid: t.governmentKid,
          deadline: new Date(t.request.deadline),
          taken_at: t.takenAt,
        })
        .onConflict((oc) => oc.column('request_id').doNothing())
        .execute();
    },

    storeSubmission(requestId, s) {
      return db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('taken_request')
          .select('closed_at')
          .where('request_id', '=', requestId)
          .forShare()
          .executeTakeFirst();
        if (!row || row.closed_at !== null) return 'closed' as const;
        const values = {
          submission_id: s.submissionId,
          enc: s.enc,
          ct: s.ct,
          received_at: s.receivedAt,
        };
        await trx
          .insertInto('submission')
          .values({ request_id: requestId, owner_id: s.ownerId, ...values })
          .onConflict((oc) => oc.columns(['request_id', 'owner_id']).doUpdateSet(values))
          .execute();
        return 'stored' as const;
      });
    },

    async dueRequests(now) {
      const rows = await db
        .selectFrom('taken_request')
        .select('request_id')
        .where('closed_at', 'is', null)
        .where('deadline', '<=', now)
        .orderBy('deadline')
        .execute();
      return rows.map((r) => r.request_id);
    },

    closeRequest(requestId, compute, at) {
      return db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('taken_request')
          .select('closed_at')
          .where('request_id', '=', requestId)
          .forUpdate()
          .executeTakeFirst();
        if (!row || row.closed_at !== null) return null;
        const subs = await trx
          .selectFrom('submission')
          .select(['owner_id', 'submission_id', 'enc', 'ct', 'received_at'])
          .where('request_id', '=', requestId)
          .orderBy('owner_id')
          .execute();
        const result = await compute(
          subs.map((s): StoredSubmission => ({
            ownerId: s.owner_id,
            submissionId: s.submission_id,
            enc: s.enc,
            ct: s.ct,
            receivedAt: s.received_at,
          })),
        );
        await trx
          .updateTable('taken_request')
          .set({ result: JSON.stringify(result), closed_at: at })
          .where('request_id', '=', requestId)
          .execute();
        await trx.deleteFrom('submission').where('request_id', '=', requestId).execute();
        return result;
      });
    },

    async unpostedResults() {
      const rows = await db
        .selectFrom('taken_request')
        .select('result')
        .where('closed_at', 'is not', null)
        .where('posted_at', 'is', null)
        .orderBy('closed_at')
        .execute();
      return rows.map((r) => r.result as Result);
    },

    async markPosted(requestId, at) {
      await db
        .updateTable('taken_request')
        .set({ posted_at: at })
        .where('request_id', '=', requestId)
        .where('posted_at', 'is', null)
        .execute();
    },

    async issueEnrolmentCode(c) {
      await db
        .insertInto('enrolment_code')
        .values({
          code_hash: c.codeHash,
          owner_id: c.ownerId,
          issued_at: c.issuedAt,
          expires_at: c.expiresAt,
        })
        .execute();
    },

    redeemEnrolmentCode(c, certify) {
      return db.transaction().execute(async (trx) => {
        // One statement checks and uses the code, so two attempts cannot both succeed
        const used = await trx
          .updateTable('enrolment_code')
          .set({ used_at: c.at })
          .where('code_hash', '=', c.codeHash)
          .where('owner_id', '=', c.ownerId)
          .where('used_at', 'is', null)
          .where('expires_at', '>', c.at)
          .returning('code_hash')
          .executeTakeFirst();
        if (!used) return null;
        const certificate = certify();
        await trx
          .insertInto('certificate')
          .values({
            owner_id: c.ownerId,
            owner_kid: certificate.owner_kid,
            code_hash: c.codeHash,
            issued_at: c.at,
            certificate: JSON.stringify(certificate),
          })
          .execute();
        return certificate;
      });
    },

    async listEnrolmentCodes() {
      const rows = await db
        .selectFrom('enrolment_code')
        .select(['owner_id', 'issued_at', 'expires_at', 'used_at'])
        .orderBy('issued_at')
        .execute();
      return rows.map((r) => ({
        ownerId: r.owner_id,
        issuedAt: r.issued_at,
        expiresAt: r.expires_at,
        usedAt: r.used_at,
      }));
    },
  };
}
