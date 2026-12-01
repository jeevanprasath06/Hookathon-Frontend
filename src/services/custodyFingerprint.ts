import { ethers } from 'ethers';

// Built from the repository's Solidity artifacts with immutable fields and trailing CBOR metadata zeroed.
// Update alongside the contracts and verify using tests/custody.test.mjs.
export const CUSTODY_FINGERPRINTS = {
  custody: { length: 10967, hash: '0xc09395e19ce3c8247b27414e04766096956465515ce071aa8ae5715faa33cd44', offsets: [701, 1034, 1404, 2224, 3464, 4438, 4507, 4710, 5281, 6781, 7392, 9097, 9535, 9803, 9892, 9993, 10097] },
  ledger: { length: 2904, hash: '0x74849e49846230842fd9f490790e161d1d7c805c30e1a15db83e3f4120dce727', offsets: [159, 240, 477, 1389, 1536, 1613, 2182] },
  valuator: { length: 4841, hash: '0xdca237700fab35a53edfd355371e26f2fb72ac5822681f74ef50fc13e37ed4a8', offsets: [188, 253, 667, 809] },
} as const;

export function matchesCustodyBytecode(code: string, name: keyof typeof CUSTODY_FINGERPRINTS): boolean {
  const fingerprint = CUSTODY_FINGERPRINTS[name];
  if (!ethers.isHexString(code) || ethers.dataLength(code) !== fingerprint.length) return false;
  const bytes = ethers.getBytes(code);
  for (const offset of fingerprint.offsets) bytes.fill(0, offset, offset + 32);
  // Zero trailing Solidity CBOR metadata (2-byte length suffix + payload) so comment-only rebuilds match.
  const cborLen = (bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1];
  if (cborLen + 2 > bytes.length) return false;
  bytes.fill(0, bytes.length - cborLen - 2, bytes.length);
  return ethers.keccak256(bytes) === fingerprint.hash;
}
