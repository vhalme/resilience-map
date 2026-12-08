/**
 * Module boundaries (ARCHITECTURE.md "Checks"). Rules for packages that don't exist yet
 * (domain, crypto) are already in place, so they hold from the first file.
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: 'no-unresolvable',
      comment: 'An import that cannot be resolved is a missing dependency, not a pass.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'packages-never-import-apps',
      comment: 'Libraries must not depend on applications.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'shared-is-a-leaf',
      comment: 'packages/shared holds contracts and types; it depends on no other workspace code.',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: { path: '^(apps|packages/(?!shared/))' },
    },
    {
      name: 'domain-is-pure',
      comment:
        'packages/domain is pure functions: no database, HTTP, filesystem or network (ADR 0004).',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: {
        path: '^(packages/(db|crypto)/|apps/)|(^|node_modules/)(pg|kysely|fastify)(/|$)',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'domain-no-io-builtins',
      severity: 'error',
      from: { path: '^packages/domain/' },
      to: { dependencyTypes: ['core'], path: '^(fs|net|http|https|child_process|node:)' },
    },
    {
      name: 'web-only-via-api',
      comment: 'The web app talks to the API over HTTP; it never imports server code.',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^(packages/(db|domain|crypto)/|apps/(?!web/))' },
    },
    {
      name: 'only-db-talks-to-postgres',
      severity: 'error',
      from: { path: '^(apps|packages)/(?!db/)' },
      to: { path: '(^|node_modules/)(pg|kysely)(/|$)' },
    },
    {
      name: 'owner-window-holds-nothing',
      comment:
        'The owner client window gets answers through the preload API only (ADR 0022 decision 4): it never imports the main process, the protocol core, Electron or Node.',
      severity: 'error',
      from: { path: '^apps/owner-client/src/renderer/' },
      to: {
        path: '^(apps/owner-client/src/(main|preload)/|packages/)|(^|node_modules/)(electron)(/|$)',
      },
    },
    {
      name: 'owner-window-no-node',
      severity: 'error',
      from: { path: '^apps/owner-client/src/renderer/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'owner-client-only-the-protocol',
      comment:
        'The owner client runs on a company machine: it uses the protocol core only, never the server-side database or domain code.',
      severity: 'error',
      from: { path: '^apps/owner-client/' },
      to: { path: '^(packages/(db|domain|shared)/|apps/(?!owner-client/)|services/)' },
    },
    {
      name: 'nothing-imports-services',
      comment: 'Services run as separate parties; no app or package depends on one.',
      severity: 'error',
      from: { path: '^(apps|packages)/' },
      to: { path: '^services/' },
    },
    {
      name: 'aggregator-is-independent',
      comment:
        'The aggregator runs as a separate party with its own database (ADR 0020): it shares only the protocol core, never the API, its database code or its contracts.',
      severity: 'error',
      from: { path: '^services/aggregator/' },
      to: { path: '^(apps/|packages/(?!crypto/)|services/(?!aggregator/))' },
    },
    {
      name: 'aggregator-storage-in-one-place',
      comment:
        'Only src/postgres (and the tests that inspect it) talk to its database; the protocol core sees the Store port.',
      severity: 'error',
      from: { path: '^services/aggregator/(?!src/postgres/|test/)' },
      to: { path: '(^|node_modules/)(pg|kysely)(/|$)' },
    },
    {
      name: 'only-crypto-implements-crypto',
      comment: 'Crypto primitives come from well-known libraries, used only in packages/crypto.',
      severity: 'error',
      from: { path: '^(apps|packages|services)/(?!crypto/)' },
      to: { path: '(^|node_modules/)(libsodium[^/]*|@noble/[^/]+|@hpke/[^/]+)(/|$)' },
    },
    {
      name: 'crypto-is-a-leaf',
      comment:
        'The protocol core depends on no other package of ours, so both aggregators, the API and the owner client can share it without pulling in storage or HTTP (PROTOCOL.md).',
      severity: 'error',
      from: { path: '^packages/crypto/' },
      to: { path: '^(apps|packages/(?!crypto/))' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Our own build output only: a bare '/dist/' would also hide packages whose entry point
    // is in node_modules/<pkg>/dist (kysely), and with them the rules about who imports them
    exclude: {
      path: '^(apps|packages|services)/[^/]+/(dist|coverage|playwright-report|test-results)/',
    },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.cjs', '.mjs'],
    },
  },
};
