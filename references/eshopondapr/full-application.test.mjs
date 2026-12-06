import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const load = (path) => JSON.parse(read(path))
const targetPath = 'contracts/full-application.reference.json'
const target = load(targetPath)
const { source, journeys } = load('journeys.json')
const manifest = load('reference.pac.json')

function assertCoverage(x) {
  assert.equal(x.sourceRevision, source.revision)
  assert.equal(x.status, 'authored-target-not-runtime-qualification')
  assert.deepEqual(Object.keys(x.traceability).sort(), journeys.map(({ id }) => id).sort())
  const used = new Set()
  for (const { id, classification, evidence } of journeys) {
    const row = x.traceability[id]
    if (classification === 'not_found') {
      assert.match(row.excluded, /not present/)
      assert.equal(row.checks, undefined)
      continue
    }
    assert.ok(evidence.length > 0 || classification === 'proposed', id)
    assert.ok(Object.hasOwn(x.imports, row.owner) || Object.hasOwn(x.authorities, row.owner) ||
      Object.hasOwn(x.workflow, row.owner) || Object.hasOwn(x, row.owner), id)
    assert.ok(row.checks.length > 0, id)
    for (const check of row.checks) {
      assert.ok(Object.hasOwn(x.checks, check), check)
      assert.ok(x.checks[check].given.length > 0 && x.checks[check].assert.length > 0, check)
      used.add(check)
    }
  }
  assert.equal(used.size, Object.keys(x.checks).length)
}

function assertOrderTarget(x) {
  const transitions = x.workflow.order
  assert.equal(new Set(transitions.map(({ from, on }) => JSON.stringify([from, on]))).size, transitions.length)
  for (const terminal of ['cancelled', 'shipped']) {
    assert.ok(transitions.some(({ to }) => to === terminal))
    assert.ok(transitions.every(({ from }) => from !== terminal))
  }
  const expected = [
    ['submitted', 'owner_cancel', 'cancelled'],
    ['submitted', 'grace_expired', 'awaiting_stock_validation'],
    ['awaiting_stock_validation', 'all_lines_reserved', 'validated'],
    ['awaiting_stock_validation', 'any_line_short', 'cancelled'],
    ['validated', 'payment_approved', 'paid'],
    ['validated', 'payment_declined', 'cancelled'],
    ['paid', 'authorized_ship', 'shipped']
  ]
  assert.deepEqual(transitions.map(({ from, on, to }) => [from, on, to]), expected)
  for (const id of ['all_lines_reserved', 'any_line_short', 'payment_approved', 'payment_declined']) {
    assert.match(transitions.find(({ on }) => on === id).effects.join(' '), {
      all_lines_reserved: /hold all SKUs atomically/,
      any_line_short: /hold no SKUs.*never call payment/,
      payment_approved: /commit held stock once/,
      payment_declined: /release all held stock once/
    }[id])
  }
}
test('complete source-inventory coverage, trace links and content pins', () => {
  assertCoverage(target)
  for (const path of Object.values(target.imports)) {
    const file = new URL(path, new URL(targetPath, import.meta.url))
    assert.ok(file.pathname.startsWith(new URL('.', import.meta.url).pathname))
    assert.ok(readFileSync(file).length > 0)
  }
  const pin = manifest.imports.find(({ path }) => path === targetPath)
  assert.equal(pin.support, 'not-lowered')
  for (const { path, sha256 } of manifest.imports)
    assert.equal(createHash('sha256').update(read(path)).digest('hex'), sha256, path)
})
test('pinned order target distinguishes checkout, all-or-nothing reservations, payment and finality', () => {
  assertOrderTarget(target)
  assert.match(target.workflow.checkout.response, /never payment confirmed/)
  assert.match(target.workflow.checkout.commitAsOne.join(' '), /clear only the submitted basket revision/)
  for (const profile of Object.values(target.profiles)) assert.match(profile.adapters.payment, /^synthetic\b/)
  assert.deepEqual(target.experience.requiredRoutes, ['/', '/authentication/{action}', '/basket', '/checkout', '/orders', '/orders/{orderNumber}'])
})
test('negative controls: missing journey, dangling check, omitted reservation, resurrection and premature shipment', () => {
  for (const [check, mutate] of [
    [assertCoverage, (x) => delete x.traceability.customer_cancel],
    [assertCoverage, (x) => { x.traceability.submit_checkout.checks = ['missing'] }],
    [assertOrderTarget, (x) => { x.workflow.order.find(y => y.on === 'all_lines_reserved').effects = ['hold an arbitrary SKU'] }],
    [assertOrderTarget, (x) => x.workflow.order.push({ from: 'cancelled', on: 'retry', to: 'paid' })],
    [assertOrderTarget, (x) => { x.workflow.order.find(y => y.on === 'authorized_ship').from = 'submitted' }]
  ]) {
    const bad = structuredClone(target)
    mutate(bad)
    assert.throws(() => check(bad), { name: 'AssertionError' })
  }
})

test('runtime gap matrix covers the complete pinned inventory without converting exclusions into passes', () => {
  const matrix=load('coverage-matrix.json');
  assert.equal(matrix.sourceRevision,source.revision);
  assert.deepEqual(Object.keys(matrix.journeys).sort(),journeys.map(x=>x.id).sort());
  for(const journey of journeys){
    const row=matrix.journeys[journey.id];
    assert.ok(['synthetic','partial','source_excluded','not_qualified'].includes(row.status),journey.id);
    assert.equal(row.status==='source_excluded',journey.classification==='not_found',journey.id);
    assert.ok(row.remaining.length>20,journey.id);
    assert.match(row.proof,/^(?:realtime\/|contracts\/|journeys\.json)/);
    assert.ok(read(row.proof).length>0,journey.id);
  }
});
