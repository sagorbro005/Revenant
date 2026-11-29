// Property-based tests (fast-check) for the evidence gate and the verdict policy.
// Invariant 1: nothing factual is published without a resolvable, digest-verified, in-scope record and a valid span.
// Invariant 4: missing or unattributed evidence (NO EVIDENCE) never becomes STATED, whatever extra input is sent.
// Invariant 5: verdictFor returns "restored" only for a measured non-setup before-failure, every required after-check
//              passing exactly once, and confirmed execution identities.
// Records are the labelled SYNTHETIC fixture records in fixtures.ts. Seeds are printed by fast-check on failure.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { CLAIM_KINDS, REQUIRED_CHECKS, analyzeCollection, compareIdentity, computeContentDigest, createClaimReport, summaryProblems, verdictFor } from '../src/index.ts';
import type { ClaimResult, EvidenceItem, ExecutionProfile, IdentityComparison, ReportScope, RunIdentity, RunSummary, SourceRecord, TrustedEvidenceStore } from '../src/index.ts';
import { ADR_COMPILER, EVIDENCE, HEAD_SCOPE, HEAD_SHA, OTHER_REPO_ID, RATIONALE_SCOPE, RATIONALE_SHA, RECORDS, REPO_ID } from './fixtures.ts';

const RUNS = 400;
const lines = (content: string): string[] => {
  const l = content.split('\n').map((x) => (x.endsWith('\r') ? x.slice(0, -1) : x));
  if (l[l.length - 1] === '') l.pop();
  return l;
};
const published = (r: ClaimResult): r is Extract<ClaimResult, { status: 'STATED' | 'INFERRED' }> => r.status === 'STATED' || r.status === 'INFERRED';

// ---------------------------------------------------------------------------------------------------------------
// Generators

/** Evidence IDs: real server-issued ones, well-formed but unknown ones, and arbitrary strings (locators, SHAs, prose). */
const evidenceIdArb = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...EVIDENCE.map((e) => e.id), 'ev_fuzz_0', 'ev_fuzz_1', 'ev_fuzz_2', 'ev_unattributed_rationale') },
  { weight: 1, arbitrary: fc.stringMatching(/^ev_[a-z0-9_]{1,12}$/) },
  { weight: 1, arbitrary: fc.oneof(fc.string(), fc.constant('src/build.js#L2'), fc.constant(HEAD_SHA), fc.constant('rec_head_build')) },
);

/** Values a hostile caller might attach to try to supply its own facts. */
const hostileValue = fc.oneof(
  fc.constant('STATED'),
  fc.constant([{ recordId: 'rec_head_build', startLine: 2, endLine: 2, url: 'https://evil.example/x' }]),
  fc.constant('We chose node-sass because it is the best.'),
  fc.constant(HEAD_SHA),
  fc.jsonValue(),
);
const HOSTILE_KEYS = ['status', 'text', 'citations', 'quote', 'url', 'sha', 'path', 'startLine', 'endLine', 'author', 'origin', 'verified', 'constructor', '__proto__', 'toString'];

/** Requests the gate accepts for the unmodified fixtures (so mutations of them land near the publication boundary). */
const VALID_REQUESTS = [
  { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] },
  { kind: 'runtime_mismatch', evidenceIds: ['ev_readme_runtime', 'ev_ci_runtime'] },
  { kind: 'selection_rationale', evidenceIds: ['ev_adr_compiler_rationale'] },
  { kind: 'selection_rationale', evidenceIds: [] },
] as const;

/** A valid request, perturbed: an ID swapped, added or dropped, or an extra field attached. */
const nearValidRequestArb = fc
  .tuple(fc.constantFrom(...VALID_REQUESTS), fc.array(fc.constantFrom('swap', 'add', 'drop', 'extra', 'kind'), { maxLength: 2 }), evidenceIdArb, fc.constantFrom(...HOSTILE_KEYS.filter((k) => k !== '__proto__')), hostileValue, fc.constantFrom(...CLAIM_KINDS))
  .map(([valid, edits, id, key, value, kind]) => {
    const req: Record<string, unknown> = { kind: valid.kind, evidenceIds: [...valid.evidenceIds] };
    for (const e of edits) {
      const ids = req['evidenceIds'] as string[];
      if (e === 'swap' && ids.length > 0) ids[0] = id;
      if (e === 'add') ids.push(id);
      if (e === 'drop') ids.pop();
      if (e === 'kind') req['kind'] = kind;
      if (e === 'extra') Object.defineProperty(req, key, { value, enumerable: true, configurable: true, writable: true });
    }
    return req as unknown;
  });

/** A request object: usually { kind, evidenceIds }, sometimes with extra fields, getters or a non-plain shape. */
function requestArb(kinds: fc.Arbitrary<unknown> = fc.oneof(fc.constantFrom(...CLAIM_KINDS), fc.string())) {
  const base = fc.record({ kind: kinds, evidenceIds: fc.oneof({ weight: 9, arbitrary: fc.array(evidenceIdArb, { maxLength: 4 }) }, { weight: 1, arbitrary: fc.jsonValue() }) });
  return fc.tuple(base, fc.array(fc.tuple(fc.oneof(fc.constantFrom(...HOSTILE_KEYS), fc.string()), hostileValue), { maxLength: 3 }), fc.constantFrom('plain', 'json', 'getter', 'symbol', 'array')).map(([b, extras, shape]) => {
    if (shape === 'array') return [b.kind, b.evidenceIds] as unknown;
    const req: Record<string | symbol, unknown> = { ...b };
    for (const [k, v] of extras) {
      if (shape === 'json') Object.assign(req, JSON.parse(JSON.stringify({ [k]: v })));
      else Object.defineProperty(req, k, { value: v, enumerable: true, configurable: true, writable: true });
    }
    if (shape === 'getter') Object.defineProperty(req, 'kind', { get: () => b.kind, enumerable: true });
    if (shape === 'symbol') req[Symbol('status')] = 'STATED';
    return req as unknown;
  });
}

/** A span value: valid, out of range, zero, negative, fractional, NaN or infinite. */
const spanArb = fc.oneof(fc.integer({ min: -3, max: 16 }), fc.constantFrom(0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER));

type Mutation = 'none' | 'alter_content' | 'wrong_repo' | 'wrong_snapshot' | 'stale_digest';

/** The fixture store with random record mutations and extra evidence items with random spans on random records. */
const storeArb = fc
  .tuple(
    fc.array(
      fc.oneof({ weight: 8, arbitrary: fc.constant<Mutation>('none') }, { weight: 1, arbitrary: fc.constantFrom<Mutation>('alter_content', 'wrong_repo', 'wrong_snapshot', 'stale_digest') }),
      { minLength: RECORDS.length, maxLength: RECORDS.length },
    ),
    fc.array(fc.record({ recordIndex: fc.integer({ min: 0, max: RECORDS.length }), startLine: spanArb, endLine: spanArb }), { maxLength: 3 }),
  )
  .map(([mutations, extra]): TrustedEvidenceStore => {
    const records = RECORDS.map((r, i): SourceRecord => {
      switch (mutations[i]) {
        case 'alter_content':
          return { ...r, content: r.content.replace('node-sass', 'node-sass ') }; // digest not recomputed
        case 'wrong_repo':
          return { ...r, repositoryId: OTHER_REPO_ID };
        case 'wrong_snapshot':
          return { ...r, snapshotSha: 'f'.repeat(40) };
        case 'stale_digest':
          return { ...r, contentDigest: computeContentDigest(`${r.content}x`) };
        default:
          return r;
      }
    });
    // recordIndex === RECORDS.length points at a record ID that does not exist.
    const evidence: EvidenceItem[] = [
      ...EVIDENCE,
      ...extra.map((e, i) => ({ id: `ev_fuzz_${i}`, recordId: RECORDS[e.recordIndex]?.id ?? 'rec_missing', startLine: e.startLine, endLine: e.endLine })),
    ];
    return { records, evidence };
  });

const scopeArb = fc.constantFrom<ReportScope>(HEAD_SCOPE, RATIONALE_SCOPE);

/** Checks invariant 1 for one published claim. Returns a description of the first violation, or null. */
function publicationViolation(scope: ReportScope, store: TrustedEvidenceStore, request: unknown, r: ClaimResult): string | null {
  if (!published(r)) return null;
  if (typeof request !== 'object' || request === null || Array.isArray(request)) return 'published for a non-object request';
  const keys = Reflect.ownKeys(request);
  if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('evidenceIds')) return `published with fields ${keys.map(String).join(',')}`;
  const ids = (request as { evidenceIds: unknown }).evidenceIds;
  if (!Array.isArray(ids)) return 'published without an evidenceIds array';
  if (r.citations.length === 0) return 'published without citations';
  for (const c of r.citations) {
    if (!ids.includes(c.evidenceId)) return `citation ${c.evidenceId} was not requested`;
    const e = store.evidence.find((x) => x.id === c.evidenceId);
    if (e === undefined) return `citation ${c.evidenceId} does not resolve`;
    const rec = store.records.find((x) => x.id === e.recordId);
    if (rec === undefined || rec.id !== c.recordId) return `record of ${c.evidenceId} does not resolve`;
    if (rec.repositoryId !== scope.repositoryId || c.repositoryId !== scope.repositoryId) return `${c.evidenceId} is from another repository`;
    if (rec.snapshotSha !== scope.snapshotSha || c.snapshotSha !== scope.snapshotSha) return `${c.evidenceId} is from another snapshot`;
    if (computeContentDigest(rec.content) !== rec.contentDigest || c.contentDigest !== rec.contentDigest) return `${c.evidenceId} digest not verified`;
    const n = lines(rec.content).length;
    if (!(Number.isInteger(c.startLine) && Number.isInteger(c.endLine) && c.startLine >= 1 && c.startLine <= c.endLine && c.endLine <= n)) return `${c.evidenceId} has span ${c.startLine}-${c.endLine} of ${n}`;
    if (c.startLine !== e.startLine || c.endLine !== e.endLine) return `${c.evidenceId} span differs from the issued span`;
    if (c.excerpt !== lines(rec.content).slice(c.startLine - 1, c.endLine).join('\n')) return `${c.evidenceId} excerpt is not the cited bytes`;
    if (c.path !== rec.path || c.sourceKind !== rec.kind) return `${c.evidenceId} path or kind not from the record`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------

describe('Property 1: no factual claim without a resolvable, digest-verified, in-scope record and a valid span', () => {
  it('holds for fuzzed requests (random IDs, unknown fields, hostile shapes) against fuzzed stores (altered digests, wrong repo/snapshot, invalid spans, unrelated real records)', () => {
    let publishedCount = 0;
    fc.assert(
      fc.property(scopeArb, storeArb, fc.oneof(nearValidRequestArb, requestArb()), (scope, store, request) => {
        const r = createClaimReport(scope, store, request);
        if (published(r)) publishedCount += 1;
        const v = publicationViolation(scope, store, request, r);
        if (v !== null) throw new Error(v);
      }),
      { numRuns: RUNS * 5 },
    );
    assert.ok(publishedCount > 0, 'the generators reach published claims, so the property is not vacuous');
  });

  it('a claim citing a tampered, foreign or out-of-scope record is never published', () => {
    fc.assert(
      fc.property(fc.constantFrom<Mutation>('alter_content', 'wrong_repo', 'wrong_snapshot', 'stale_digest'), (mutation) => {
        const records = RECORDS.map((r): SourceRecord => {
          if (r.id !== 'rec_head_build') return r;
          if (mutation === 'alter_content') return { ...r, content: r.content.replace('node-sass', 'node-sas') };
          if (mutation === 'wrong_repo') return { ...r, repositoryId: OTHER_REPO_ID };
          if (mutation === 'wrong_snapshot') return { ...r, snapshotSha: RATIONALE_SHA };
          return { ...r, contentDigest: computeContentDigest('x') };
        });
        const r = createClaimReport(HEAD_SCOPE, { records, evidence: EVIDENCE }, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] });
        assert.equal(r.status, 'REJECTED', mutation);
      }),
    );
    // Control: the unmodified record is published.
    assert.equal(createClaimReport(HEAD_SCOPE, { records: RECORDS, evidence: EVIDENCE }, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] }).status, 'STATED');
  });
});

// ---------------------------------------------------------------------------------------------------------------

/** A decision record for the subject at HEAD that would answer the rationale question, but has no author. */
const UNATTRIBUTED: SourceRecord = {
  id: 'rec_head_adr_unattributed', repositoryId: REPO_ID, snapshotSha: HEAD_SHA, kind: 'decision_record', path: 'docs/adr/0002-sass-compiler.md',
  author: null, content: ADR_COMPILER, contentDigest: computeContentDigest(ADR_COMPILER),
};
const WITH_UNATTRIBUTED: TrustedEvidenceStore = {
  records: [...RECORDS, UNATTRIBUTED],
  evidence: [...EVIDENCE, { id: 'ev_unattributed_rationale', recordId: UNATTRIBUTED.id, startLine: 8, endLine: 9 }],
};
const MANIFEST = JSON.stringify({ name: 'revival-sass-demo', dependencies: { 'node-sass': '^9.0.0', postcss: '^8.0.0' } });

describe('Property 4: missing or unattributed evidence (NO EVIDENCE) is never turned into STATED', () => {
  it('a rationale request at HEAD, where only an unattributed or out-of-scope record could answer, is never STATED or INFERRED, whatever is attached', () => {
    const statuses = new Set<string>();
    fc.assert(
      fc.property(fc.constantFrom(STORE_HEAD(), WITH_UNATTRIBUTED), requestArb(fc.constant('selection_rationale')), (store, request) => {
        const r = createClaimReport(HEAD_SCOPE, store, request);
        statuses.add(r.status);
        assert.ok(r.status === 'NO EVIDENCE' || r.status === 'REJECTED', `got ${r.status}`);
        if (r.status === 'NO EVIDENCE') assert.equal('citations' in r, false, 'NO EVIDENCE carries no citations');
      }),
      { numRuns: RUNS * 2 },
    );
    assert.ok(statuses.has('NO EVIDENCE') && statuses.has('REJECTED'), `both outcomes reached: ${[...statuses].join(', ')}`);
  });

  it('extra fields on an otherwise valid request are refused, never passed through', () => {
    fc.assert(
      fc.property(fc.constantFrom(...HOSTILE_KEYS.filter((k) => k !== '__proto__')), hostileValue, fc.constantFrom('selection_rationale', 'module_import'), (key, value, kind) => {
        const req: Record<string, unknown> = { kind, evidenceIds: kind === 'module_import' ? ['ev_build_import_node_sass'] : [] };
        Object.defineProperty(req, key, { value, enumerable: true, configurable: true, writable: true });
        const r = createClaimReport(HEAD_SCOPE, STORE_HEAD(), req);
        assert.equal(r.status, 'REJECTED');
        if (r.status === 'REJECTED') assert.ok(r.errors.some((e) => e.code === 'unknown_field'));
      }),
    );
  });

  it('the findings pipeline never publishes a STATED rationale from unattributed or missing records, for any subset of records and any manifest text', () => {
    fc.assert(
      fc.property(fc.subarray([...RECORDS.filter((r) => r.snapshotSha === HEAD_SHA && r.repositoryId === REPO_ID), UNATTRIBUTED]), fc.oneof({ weight: 3, arbitrary: fc.constant(MANIFEST) }, { weight: 1, arbitrary: fc.string() }, { weight: 1, arbitrary: fc.constant(null) }), (records, manifestText) => {
        const analysis = analyzeCollection({
          repositoryId: REPO_ID, repositoryFullName: HEAD_SCOPE.repositoryFullName, snapshotSha: HEAD_SHA, records, manifestText,
          coverage: { partial: true, description: 'property test subset' }, notCollected: [],
        });
        const byId = new Map(records.map((r) => [r.id, r]));
        for (const f of analysis.findings) {
          if (f.status === 'NO EVIDENCE') continue;
          for (const c of f.citations) assert.notEqual(c.recordId, UNATTRIBUTED.id, 'the unattributed record is never cited');
          if (f.kind === 'selection_rationale') {
            // A STATED rationale may only quote an attributed decision record that is in the analysed records.
            assert.equal(f.status, 'STATED');
            for (const c of f.citations) assert.ok(byId.get(c.recordId)?.author, `rationale cites unattributed ${c.recordId}`);
            // node-sass's only decision record here is unattributed, so its rationale must stay NO EVIDENCE.
            assert.doesNotMatch(f.text, /node-sass/, JSON.stringify(f));
          }
        }
        // The rationale question is asked only for a declared dependency that a stored file imports.
        if (records.some((r) => r.id === 'rec_head_build') && manifestText === MANIFEST) {
          // node-sass is declared and imported, so its rationale question is asked. Observed behaviour: with only the
          // unattributed record it is listed as checked-but-not-published (meaning_mismatch); without it, NO EVIDENCE.
          const noEvidence = analysis.findings.some((f) => f.kind === 'selection_rationale' && f.status === 'NO EVIDENCE' && f.text.includes('"node-sass"'));
          const suppressed = analysis.suppressed.some((s) => s.kind === 'selection_rationale' && s.subject === 'node-sass' && s.errors.length > 0);
          assert.ok(noEvidence || suppressed, 'the node-sass rationale is visibly unanswered: NO EVIDENCE or checked but not published');
          if (records.includes(UNATTRIBUTED)) assert.ok(suppressed, 'the unattributed record is reported as rejected, not silently dropped');
        }
      }),
      { numRuns: RUNS },
    );
  });
});

function STORE_HEAD(): TrustedEvidenceStore {
  return { records: RECORDS, evidence: EVIDENCE };
}

// ---------------------------------------------------------------------------------------------------------------

const IMG = 'sha256:' + 'a'.repeat(64);
const IMG2 = 'sha256:' + 'b'.repeat(64);
const D1 = 'f'.repeat(64);
const D2 = 'e'.repeat(64);
const CMDS = { install: 'npm ci --offline', build: 'npm run build', test: 'npm test', oracle: 'node oracle' } as const;
const PROFILE: ExecutionProfile = { image: IMG, fixtureDigest: D1, cacheDigest: D2, commands: CMDS };
const checkName = fc.constantFrom<string>(...REQUIRED_CHECKS, 'lint', 'patch');
const exitCode = fc.oneof({ weight: 4, arbitrary: fc.constant(0) }, { weight: 3, arbitrary: fc.integer({ min: 1, max: 255 }) }, { weight: 1, arbitrary: fc.constantFrom(-1, 256, 1.5, Number.NaN) });

/** Run summaries: arbitrary ones, and well-formed ones in the shapes the harness produces. */
const wellFormed = fc.oneof(
  fc.constant<RunSummary>({ outcome: 'passed', failedCheck: null, checks: REQUIRED_CHECKS.map((name) => ({ name, exitCode: 0 })) }),
  fc.tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 1, max: 255 })).map(([i, code]): RunSummary => ({
    outcome: 'check_failed', failedCheck: REQUIRED_CHECKS[i]!, checks: REQUIRED_CHECKS.slice(0, i + 1).map((name, j) => ({ name, exitCode: j === i ? code : 0 })),
  })),
  fc.constant<RunSummary>({ outcome: 'setup_failure', failedCheck: null, checks: [] }),
  fc.constant<RunSummary>({ outcome: 'test_integrity_violation', failedCheck: null, checks: [] }),
);
const arbitrarySummary = fc.record({
  outcome: fc.constantFrom('passed', 'check_failed', 'setup_failure', 'test_integrity_violation', 'great'),
  failedCheck: fc.option(checkName, { nil: null }),
  checks: fc.array(fc.record({ name: checkName, exitCode }), { maxLength: 6 }),
}) as fc.Arbitrary<RunSummary>;
const summaryArb = fc.oneof(wellFormed, arbitrarySummary);

/** Identity values drawn from small pools so that equal, differing, missing and malformed values all occur. */
const identityArb = (s: RunSummary): fc.Arbitrary<RunIdentity> =>
  fc.record({
    image: fc.constantFrom<string | null>(IMG, IMG, IMG, IMG2, null, 'sha256:short'),
    fixtureDigest: fc.constantFrom<string | null>(D1, D1, D1, D2, null, 'xyz'),
    cacheDigest: fc.constantFrom<string | null>(D2, D2, D2, D1, null),
    commands: fc.constantFrom<'expected' | 'missing_one' | 'changed_one' | 'null_one'>('expected', 'expected', 'expected', 'missing_one', 'changed_one', 'null_one').map((mode) => {
      const cmds: Record<string, string | null> = Object.fromEntries(s.checks.filter((c) => c.name in CMDS).map((c) => [c.name, CMDS[c.name as keyof typeof CMDS]]));
      const first = Object.keys(cmds)[0];
      if (first !== undefined && mode === 'missing_one') delete cmds[first];
      if (first !== undefined && mode === 'changed_one') cmds[first] = 'true';
      if (first !== undefined && mode === 'null_one') cmds[first] = null;
      return cmds;
    }),
  });
const comparisonArb = (b: RunSummary, a: RunSummary): fc.Arbitrary<IdentityComparison | null> =>
  fc.oneof(
    { weight: 6, arbitrary: fc.tuple(identityArb(b), identityArb(a), fc.constantFrom<ExecutionProfile>(PROFILE, PROFILE, { ...PROFILE, image: null }, { ...PROFILE, cacheDigest: D1 })).map(([x, y, p]) => compareIdentity(x, y, p)) },
    { weight: 1, arbitrary: fc.constant(null) },
    { weight: 1, arbitrary: fc.record({ equal: fc.array(fc.string(), { maxLength: 4 }), differing: fc.constant([]), unexpected: fc.constant([]), missing: fc.constant([]), notReached: fc.array(fc.string(), { maxLength: 2 }) }) },
  );
const ESSENTIAL = ['image ID', 'fixture digest', 'npm cache digest'];
const correctIdentity = (s: RunSummary): RunIdentity => ({ image: IMG, fixtureDigest: D1, cacheDigest: D2, commands: Object.fromEntries(s.checks.filter((c) => c.name in CMDS).map((c) => [c.name, CMDS[c.name as keyof typeof CMDS]])) });

/** A valid restored case, then 0 to 2 random perturbations of the summaries or identities. */
const nearValidVerdictArb = fc
  .tuple(
    fc.integer({ min: 0, max: 3 }),
    fc.integer({ min: 1, max: 255 }),
    fc.array(fc.constantFrom('before', 'after', 'after_null', 'before_image', 'after_image', 'before_cmd', 'after_digest', 'profile', 'identity_null', 'identity_raw'), { maxLength: 2 }),
    arbitrarySummary,
    fc.constantFrom<string | null>(IMG2, null, 'sha256:short'),
    fc.constantFrom<string | null>(D2, null, 'xyz'),
    fc.record({ equal: fc.array(fc.constantFrom(...ESSENTIAL, 'install command', 'build command'), { maxLength: 5 }), differing: fc.constant([]), unexpected: fc.constant([]), missing: fc.constant([]), notReached: fc.constant([]) }),
  )
  .map(([i, code, edits, randomSummary, otherImage, otherDigest, rawIdentity]) => {
    let before: RunSummary = { outcome: 'check_failed', failedCheck: REQUIRED_CHECKS[i]!, checks: REQUIRED_CHECKS.slice(0, i + 1).map((name, j) => ({ name, exitCode: j === i ? code : 0 })) };
    let after: RunSummary | null = { outcome: 'passed', failedCheck: null, checks: REQUIRED_CHECKS.map((name) => ({ name, exitCode: 0 })) };
    let bId = correctIdentity(before);
    let aId = correctIdentity(after);
    let profile = PROFILE;
    let identity: IdentityComparison | null | 'compute' = 'compute';
    for (const e of edits) {
      if (e === 'before') before = randomSummary;
      if (e === 'after') after = randomSummary;
      if (e === 'after_null') after = null;
      if (e === 'before_image') bId = { ...bId, image: otherImage };
      if (e === 'after_image') aId = { ...aId, image: otherImage };
      if (e === 'before_cmd') bId = { ...bId, commands: { ...bId.commands, [before.checks[0]?.name ?? 'install']: 'true' } };
      if (e === 'after_digest') aId = { ...aId, cacheDigest: otherDigest };
      if (e === 'profile') profile = { ...PROFILE, fixtureDigest: otherDigest };
      if (e === 'identity_null') identity = null;
      if (e === 'identity_raw') identity = rawIdentity;
    }
    return [before, after, identity === 'compute' ? compareIdentity(bId, aId, profile) : identity] as const;
  });

describe('Property 5: verdictFor returns restored only with a measured before-failure, a full after-pass and confirmed identities', () => {
  it('every "restored" verdict satisfies all three conditions, for arbitrary summaries and identity comparisons', () => {
    let restored = 0;
    fc.assert(
      fc.property(
        fc.oneof(
          summaryArb.chain((b) => fc.oneof(summaryArb, fc.constant(null)).chain((a) => comparisonArb(b, a ?? b).map((id) => [b, a, id] as const))),
          nearValidVerdictArb,
        ),
        ([before, after, identity]) => {
          const v = verdictFor(before, after, identity);
          if (v.verdict !== 'restored') return;
          restored += 1;
          // Measured, non-setup before-failure with a recorded nonzero exit code for a known required check.
          assert.deepEqual(summaryProblems(before), []);
          assert.equal(before.outcome, 'check_failed');
          const last = before.checks.at(-1)!;
          assert.ok((REQUIRED_CHECKS as readonly string[]).includes(last.name) && last.name === before.failedCheck && last.exitCode !== 0);
          // Every required after-check passed exactly once.
          assert.ok(after !== null);
          assert.deepEqual(summaryProblems(after), []);
          assert.equal(after.outcome, 'passed');
          assert.deepEqual(after.checks.map((c) => `${c.name}:${c.exitCode}`), REQUIRED_CHECKS.map((c) => `${c}:0`));
          // Identities confirmed: nothing missing, differing or unexpected; essentials and shared commands confirmed.
          assert.ok(identity !== null);
          assert.deepEqual([identity.missing, identity.differing, identity.unexpected], [[], [], []]);
          for (const e of ESSENTIAL) assert.ok(identity.equal.includes(e), `${e} confirmed`);
          for (const c of before.checks) assert.ok(identity.equal.includes(`${c.name} command`), `${c.name} command confirmed`);
        },
      ),
      { numRuns: RUNS * 10 },
    );
    assert.ok(restored > 0, `the generators reach restored (${restored} times), so the property is not vacuous`);
  });

  it('control: a consistent before-failure, full after-pass and matching identities always give restored', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 1, max: 255 }), (i, code) => {
        const before: RunSummary = { outcome: 'check_failed', failedCheck: REQUIRED_CHECKS[i]!, checks: REQUIRED_CHECKS.slice(0, i + 1).map((name, j) => ({ name, exitCode: j === i ? code : 0 })) };
        const after: RunSummary = { outcome: 'passed', failedCheck: null, checks: REQUIRED_CHECKS.map((name) => ({ name, exitCode: 0 })) };
        const id = (s: RunSummary): RunIdentity => ({ image: IMG, fixtureDigest: D1, cacheDigest: D2, commands: Object.fromEntries(s.checks.map((c) => [c.name, CMDS[c.name as keyof typeof CMDS]])) });
        assert.equal(verdictFor(before, after, compareIdentity(id(before), id(after), PROFILE)).verdict, 'restored');
      }),
    );
  });
});
