import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { claimable } from './claim-keeper.mjs';

test('claim window follows the contract block bounds', () => {
  const c = { user: '0x0000000000000000000000000000000000000001', claimed: false, commitBlock: 100n };
  assert.equal(claimable(c, 100), false);
  assert.equal(claimable(c, 101), true);
  assert.equal(claimable(c, 356), true);
  assert.equal(claimable(c, 357), false);
  assert.equal(claimable({ ...c, claimed: true }, 101), false);
  assert.equal(claimable({ ...c, user: ethers.ZeroAddress }, 101), false);
});
