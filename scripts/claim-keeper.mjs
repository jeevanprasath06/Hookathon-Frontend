import { ethers } from 'ethers';
import { pathToFileURL } from 'node:url';

// This process submits real transactions only when explicitly started by an operator.
const abi = [
  'event GachaCommitted(uint256 indexed commitmentId, address indexed user, bytes32 indexed poolId, uint16 epicThreshold, uint256 surchargeUsdc)',
  'function rollCommitments(uint256) view returns (address user, uint96 surchargeUsdc, uint32 commitBlock, uint16 epicThreshold, uint64 nonce, bool claimed, bool questActive, uint128 notionalUsdc, bytes32 poolId)',
  'function claimRoll(uint256)',
];

export function claimable(commitment, currentBlock) {
  const n = BigInt(currentBlock);
  const block = BigInt(commitment.commitBlock);
  return commitment.user !== ethers.ZeroAddress && !commitment.claimed && n > block && n <= block + 256n;
}

export async function runKeeper({ rpcUrl, privateKey, hookAddress, chainId, pollMs = 5000 }) {
  if (!rpcUrl || !privateKey || !hookAddress || !chainId) throw new Error('Missing keeper configuration');
  if (!Number.isSafeInteger(pollMs) || pollMs < 1000) throw new Error('Invalid polling interval');
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(chainId)) throw new Error('RPC chain ID mismatch');
  const signer = new ethers.Wallet(privateKey, provider);
  const hook = new ethers.Contract(ethers.getAddress(hookAddress), abi, signer);
  if ((await provider.getCode(await hook.getAddress())) === '0x') throw new Error('Hook has no deployed code');
  const event = hook.interface.getEvent('GachaCommitted');
  if (!event) throw new Error('Missing commitment event');
  console.log(`Keeper started on chain ${network.chainId}, hook ${hook.target}, account ${signer.address}`);
  for (;;) {
    try {
      const head = await provider.getBlockNumber();
      const ids = new Set();
      // Rescan the full eligible window on every pass; this recovers after restarts and reorgs.
      for (let from = Math.max(0, head - 256); from <= head; from += 64) {
        const logs = await provider.getLogs({ address: hook.target, topics: [event.topicHash], fromBlock: from, toBlock: Math.min(from + 63, head) });
        for (const log of logs) {
          const parsed = hook.interface.parseLog(log);
          if (parsed) ids.add(parsed.args.commitmentId.toString());
        }
      }
      for (const id of ids) {
        try {
          const now = await provider.getBlockNumber();
          const commitment = await hook.rollCommitments(id);
          if (!claimable(commitment, now)) continue;
          if (BigInt(now) >= BigInt(commitment.commitBlock) + 240n) console.warn(`Commitment ${id} is close to expiry`);
          if (BigInt(now) >= BigInt(commitment.commitBlock) + 256n) continue; // A new transaction cannot enter the completed head block.
          const tx = await hook.claimRoll(id);
          console.log(`Submitted commitment ${id}: ${tx.hash}`);
          // Bounded wait keeps the event scan alive during network disruption.
          await provider.waitForTransaction(tx.hash, 1, 30000);
        } catch (error) {
          console.warn(`Commitment ${id} could not be claimed: ${error.shortMessage ?? error.message}`);
        }
      }
    } catch (error) {
      console.error(`Keeper scan failed: ${error.shortMessage ?? error.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runKeeper({
    rpcUrl: process.env.KEEPER_RPC_URL,
    privateKey: process.env.KEEPER_PRIVATE_KEY,
    hookAddress: process.env.KEEPER_HOOK_ADDRESS,
    chainId: process.env.KEEPER_CHAIN_ID,
    pollMs: Number(process.env.KEEPER_POLL_MS ?? '5000'),
  }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
