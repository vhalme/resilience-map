import type { Certificate, Result } from '@resmap/crypto';
import type { Store, StoredSubmission, TakenRequest } from '../../src/store.ts';

/** The Store in memory, with the same rules as the Postgres one (both run the same tests). */
export function memoryStore(): Store {
  const requests = new Map<
    string,
    TakenRequest & { result: Result | null; posted: boolean; subs: Map<string, StoredSubmission> }
  >();
  const codes = new Map<
    string,
    { ownerId: string; issuedAt: Date; expiresAt: Date; usedAt: Date | null }
  >();
  const certificates: Certificate[] = [];
  return {
    getRequest: (id) => {
      const r = requests.get(id);
      return Promise.resolve(
        r && {
          request: r.request,
          invitation: r.invitation,
          governmentKid: r.governmentKid,
          closed: r.closed,
        },
      );
    },
    takeRequest: (t) => {
      if (!requests.has(t.request.request_id))
        requests.set(t.request.request_id, {
          request: t.request,
          invitation: t.invitation,
          governmentKid: t.governmentKid,
          closed: false,
          result: null,
          posted: false,
          subs: new Map(),
        });
      return Promise.resolve();
    },
    storeSubmission: (id, s) => {
      const r = requests.get(id);
      if (!r || r.closed) return Promise.resolve('closed');
      r.subs.set(s.ownerId, s);
      return Promise.resolve('stored');
    },
    dueRequests: (now) =>
      Promise.resolve(
        [...requests.values()]
          .filter((r) => !r.closed && Date.parse(r.request.deadline) <= now.getTime())
          .map((r) => r.request.request_id),
      ),
    closeRequest: async (id, compute) => {
      const r = requests.get(id);
      if (!r || r.closed) return null;
      const subs = [...r.subs.values()].sort((a, b) => (a.ownerId < b.ownerId ? -1 : 1));
      const result = await compute(subs);
      r.result = result;
      r.closed = true;
      r.subs.clear();
      return result;
    },
    unpostedResults: () =>
      Promise.resolve(
        [...requests.values()].filter((r) => r.result && !r.posted).map((r) => r.result!),
      ),
    markPosted: (id) => {
      const r = requests.get(id);
      if (r) r.posted = true;
      return Promise.resolve();
    },
    issueEnrolmentCode: (c) => {
      if (codes.has(c.codeHash)) return Promise.reject(new Error('duplicate code'));
      codes.set(c.codeHash, { ...c, usedAt: null });
      return Promise.resolve();
    },
    redeemEnrolmentCode: (c, certify) => {
      const code = codes.get(c.codeHash);
      if (!code || code.ownerId !== c.ownerId || code.usedAt || code.expiresAt <= c.at)
        return Promise.resolve(null);
      code.usedAt = c.at;
      const certificate = certify();
      certificates.push(certificate);
      return Promise.resolve(certificate);
    },
    listEnrolmentCodes: () => Promise.resolve([...codes.values()]),
  };
}
