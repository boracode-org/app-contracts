import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectQueryEvidence, checkQueryReceipt, runQueryQualification} from './query-receipt.mjs';

test('real Jellyfin query qualification binds current evidence and rejects stale and incomplete receipts', async t => {
  const observed = await collectQueryEvidence();
  const receipt = await runQueryQualification();
  assert.equal(checkQueryReceipt(receipt, observed), 'PASS');
  const checks = [
    [{...receipt, target: {...receipt.target, revision: 'a'.repeat(40)}}, 'EVIDENCE_MISMATCH'],
    [{...receipt, target: {...receipt.target, fixtureSha256: 'b'.repeat(64)}}, 'EVIDENCE_MISMATCH'],
    [{...receipt, target: {...receipt.target, artifactSha256: 'c'.repeat(64)}}, 'EVIDENCE_MISMATCH'],
    [{...receipt, target: {...receipt.target, runnerSha256: 'd'.repeat(64)}}, 'EVIDENCE_MISMATCH'],
    [{...receipt, target: {...receipt.target, suiteSha256: 'e'.repeat(64)}}, 'EVIDENCE_MISMATCH'],
    [{...receipt, target: {...receipt.target, contract: {...receipt.target.contract, imports: []}}}, 'EVIDENCE_MISMATCH'],
    [{...receipt, result: {...receipt.result, passed: 2, skipped: 1}}, 'SUITE_INCOMPLETE'],
    [{...receipt, result: {...receipt.result, passed: 2, todo: 1}}, 'SUITE_INCOMPLETE'],
    [{...receipt, result: {...receipt.result, passed: 4, tests: 4}}, 'SUITE_INCOMPLETE']
  ];
  for (const [candidate, expected] of checks) assert.equal(checkQueryReceipt(candidate, observed), expected);
  t.diagnostic(JSON.stringify(receipt));
});
