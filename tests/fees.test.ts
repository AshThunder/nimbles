import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/store'
import { Engine } from '../server/engine'
import { MockChain } from '../server/chain'
import { ADMIN_DEFAULT } from '../server/auth'

const make = () => {
  const store = new Store(mkdtempSync(join(tmpdir(), 'nb-fee-')), false, 'mainnet')
  const chain = new MockChain()
  return { e: new Engine(store, chain), chain, store }
}

test('liabilities include the treasury', () => {
  const { e, store } = make()
  store.db.profiles.a = { address: 'a', name: 'a', jarLuna: 300 } as any
  store.db.pool = { luna: 50 }
  store.db.treasury = { luna: 40 }
  const l = e.liabilities()
  assert.equal(l.treasury, 40)
  assert.equal(l.total, 390)
})

test('the pool pays 5% a day with no 2 NIM ceiling on a big pool', () => {
  const { e, store } = make()
  store.db.profiles.a = { address: 'a', name: 'a', jarLuna: 1_000_000, jarUnlockAt: Date.now() + 864e5, lockStartAt: Date.now() } as any
  e.pool.luna = 10_000 * 1e5
  const info = e.poolInfo('a')
  assert.equal(info.dailyCap, 0, 'uncapped is reported as 0')
  assert.equal(info.today, 50_000_000)
  assert.equal(e.payPool().paid, 50_000_000)
  assert.equal(e.pool.luna, 950_000_000)
})

test('POOL_DAILY_CAP_NIM still sets a cap when asked', () => {
  const { e } = make()
  process.env.POOL_DAILY_CAP_NIM = '3'
  try { assert.equal(e.poolInfo().dailyCap, 3 * 1e5) } finally { delete process.env.POOL_DAILY_CAP_NIM }
})

test('treasury withdraw pays the owner wallet and records it', async () => {
  const { e, chain } = make()
  e.treasury.luna = 12_345
  e.treasury.earnedTotal = 20_000
  const r = await e.withdrawTreasury()
  assert.equal(r.luna, 12_345)
  assert.equal(e.treasury.luna, 0)
  assert.equal(e.treasury.withdrawnTotal, 12_345)
  assert.ok(e.treasury.lastWithdrawAt)
  assert.deepEqual(chain.paid.map((p) => [p.to, p.luna, p.memo]), [[ADMIN_DEFAULT, 12_345, 'nb:treasury']])
  await assert.rejects(e.withdrawTreasury(), /empty/)
})

test('treasury address: TREASURY_ADDRESS, else the admin wallet', () => {
  const { e } = make()
  assert.equal(e.treasuryAddress({ TREASURY_ADDRESS: 'NQ00 TEST' }), 'NQ00 TEST')
  assert.equal(e.treasuryAddress({ ADMIN_ADDRESSES: 'NQ11 AAAA, NQ22 BBBB' }), 'NQ11 AAAA')
  assert.equal(e.treasuryAddress({}), ADMIN_DEFAULT)
})

test('treasury withdraw puts the balance back when the send fails', async () => {
  const { e, chain } = make()
  e.treasury.luna = 777
  chain.failPays = true
  await assert.rejects(e.withdrawTreasury(), /did not go through/)
  assert.equal(e.treasury.luna, 777)
  assert.equal(e.treasury.withdrawnTotal ?? 0, 0)
  assert.equal(chain.paid.length, 0)
  chain.failPays = false
  assert.equal((await e.withdrawTreasury()).luna, 777)
})
