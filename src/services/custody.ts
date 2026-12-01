import { ethers } from 'ethers';
import { CUSTODY_ABI, ERC20_ABI, LP_LEDGER_ABI, LP_VALUATOR_ABI, POSITION_MANAGER_ABI } from '../abi';
import { CONTRACT_ADDRESSES, CUSTODY_CONFIG, POOL_ID, poolForQuote, UI_CONFIG, type PoolQuote } from '../config/contracts';
import { getLogsWithFallback } from './logRanges';
import { matchesCustodyBytecode } from './custodyFingerprint';
import { buildLogReaders, isValidTickRange, previewAddLiquidity, readProvider, safeBlockNumber, type TickRange } from './web3';

const MAX_UINT128 = (1n << 128n) - 1n;
const Q96 = 1n << 96n;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const matchesPool = (key: { currency0: string; currency1: string; fee: bigint; tickSpacing: bigint; hooks: string }, poolId = POOL_ID) =>
  same(ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint24', 'int24', 'address'],
    [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
  )), poolId);

export interface CustodyStatus {
  address: string;
  positionManager: string;
  deploymentBlock: number;
  bonusConnected: boolean;
  accountingDisabled: boolean;
  poolRateWad: bigint;
  poolPaused: boolean;
}

export interface CustodyPosition extends TickRange {
  tokenId: bigint;
  liquidity: bigint;
}

/** Retry failed read operations with each configured RPC without bypassing validation. */
async function custodyRead<T>(read: (provider: ethers.Provider) => Promise<T>): Promise<T> {
  try { return await read(readProvider); } catch { /* Retry individual RPCs. */ }
  for (const { provider } of readProvider.providerConfigs) {
    try { return await read(provider); } catch { /* Try the next RPC. */ }
  }
  throw new Error('Unable to verify custody because the network request failed. Please retry.');
}

const statusInFlight = new Map<string, Promise<CustodyStatus | null>>();
const verifiedImmutableCache = new Map<string, { ledger: string; valuator: string }>();

/** Check the configured deployment's immutable links before using it (deduped in-flight, immutable checks cached). */
export async function fetchCustodyStatus(pool: PoolQuote = 'USDC'): Promise<CustodyStatus | null> {
  if (!CUSTODY_CONFIG.address && !CUSTODY_CONFIG.deploymentBlock) return null;
  if (!ethers.isAddress(CUSTODY_CONFIG.address) || CUSTODY_CONFIG.address === ethers.ZeroAddress ||
      !ethers.isAddress(CUSTODY_CONFIG.positionManager) || CUSTODY_CONFIG.positionManager === ethers.ZeroAddress ||
      !/^\d+$/.test(CUSTODY_CONFIG.deploymentBlock)) throw new Error('Configure the custody address, deployment block and trusted PositionManager.');
  const address = ethers.getAddress(CUSTODY_CONFIG.address);
  const deploymentBlock = Number(CUSTODY_CONFIG.deploymentBlock);
  if (!Number.isSafeInteger(deploymentBlock)) throw new Error('Invalid custody deployment block.');

  const inflightKey = `${address.toLowerCase()}-${pool}`;
  const pending = statusInFlight.get(inflightKey);
  if (pending) return pending;

  const task = (async (): Promise<CustodyStatus> => {
    const custody = new ethers.Contract(address, CUSTODY_ABI, readProvider);
    const staticKey = `${address.toLowerCase()}-${CUSTODY_CONFIG.positionManager.toLowerCase()}-${CONTRACT_ADDRESSES.hook.toLowerCase()}-${CONTRACT_ADDRESSES.permit2.toLowerCase()}-${CONTRACT_ADDRESSES.poolManager.toLowerCase()}`;
    let verified = verifiedImmutableCache.get(staticKey);
    let accountingDisabled: unknown;

    if (!verified) {
      const [code, currentBlock, hookAddress, positionManager, permit2, ledger, valuator, disabled] = await Promise.all([
        custodyRead((p) => p.getCode(address)), safeBlockNumber(),
        custodyRead((p) => (custody.connect(p) as ethers.Contract).hook()),
        custodyRead((p) => (custody.connect(p) as ethers.Contract).positionManager()),
        custodyRead((p) => (custody.connect(p) as ethers.Contract).permit2()),
        custodyRead((p) => (custody.connect(p) as ethers.Contract).ledger()),
        custodyRead((p) => (custody.connect(p) as ethers.Contract).valuator()),
        custodyRead((p) => (custody.connect(p) as ethers.Contract).accountingDisabled()),
      ]);
      accountingDisabled = disabled;
      if (!matchesCustodyBytecode(code, 'custody') || deploymentBlock > currentBlock || !same(hookAddress, CONTRACT_ADDRESSES.hook) ||
          !same(positionManager, CUSTODY_CONFIG.positionManager) ||
          !same(permit2, CONTRACT_ADDRESSES.permit2) || same(ledger, ethers.ZeroAddress) || same(valuator, ethers.ZeroAddress)) {
        throw new Error('Custody bytecode or deployment configuration does not match this pool.');
      }
      const pm = new ethers.Contract(positionManager, POSITION_MANAGER_ABI, readProvider);
      const lpLedger = new ethers.Contract(ledger, LP_LEDGER_ABI, readProvider);
      const lpValuator = new ethers.Contract(valuator, LP_VALUATOR_ABI, readProvider);
      const hook = new ethers.Contract(hookAddress, ['function owner() view returns(address)'], readProvider);
      const [manager, pmPermit, ledgerCustody, ledgerOwner, hookOwner, valHook, valManager, ledgerCode, valuatorCode] = await Promise.all([
        custodyRead((p) => (pm.connect(p) as ethers.Contract).poolManager()),
        custodyRead((p) => (pm.connect(p) as ethers.Contract).permit2()),
        custodyRead((p) => (lpLedger.connect(p) as ethers.Contract).custody()),
        custodyRead((p) => (lpLedger.connect(p) as ethers.Contract).owner()),
        custodyRead((p) => (hook.connect(p) as ethers.Contract).owner()),
        custodyRead((p) => (lpValuator.connect(p) as ethers.Contract).hook()),
        custodyRead((p) => (lpValuator.connect(p) as ethers.Contract).manager()),
        custodyRead((p) => p.getCode(ledger)), custodyRead((p) => p.getCode(valuator)),
      ]);
      if (!same(manager, CONTRACT_ADDRESSES.poolManager) || !same(pmPermit, permit2) || !same(ledgerCustody, address) ||
          !same(ledgerOwner, hookOwner) || !same(valHook, hookAddress) || !same(valManager, manager) ||
          !matchesCustodyBytecode(ledgerCode, 'ledger') || !matchesCustodyBytecode(valuatorCode, 'valuator')) {
        throw new Error('Custody dependencies do not match the configured pool.');
      }
      verified = { ledger, valuator };
      verifiedImmutableCache.set(staticKey, verified);
    }

    const lpLedger = new ethers.Contract(verified.ledger, LP_LEDGER_ABI, readProvider);
    const hook = new ethers.Contract(CONTRACT_ADDRESSES.hook, ['function pityCustody() view returns(address)'], readProvider);
    const [liveDisabled, poolSettings, bonusConnected] = await Promise.all([
      accountingDisabled !== undefined
        ? Promise.resolve(accountingDisabled)
        : custodyRead((p) => (custody.connect(p) as ethers.Contract).accountingDisabled()),
      custodyRead((p) => (lpLedger.connect(p) as ethers.Contract).poolSettings(poolForQuote(pool).id)),
      custodyRead((p) => (hook.connect(p) as ethers.Contract).pityCustody())
        .then((res) => same(res, address))
        .catch(() => false),
    ]);
    return {
      address,
      positionManager: CUSTODY_CONFIG.positionManager,
      deploymentBlock,
      bonusConnected,
      accountingDisabled: Boolean(liveDisabled),
      poolRateWad: BigInt(poolSettings.rateWad),
      poolPaused: Boolean(poolSettings.paused),
    };
  })().finally(() => {
    statusInFlight.delete(inflightKey);
  });

  statusInFlight.set(inflightKey, task);
  return task;
}

const positionsCache = new Map<string, CustodyPosition[]>();
const positionsInFlight = new Map<string, Promise<CustodyPosition[]>>();

export function getCachedCustodyPositions(userAddress: string, pool: PoolQuote = 'USDC'): CustodyPosition[] | null {
  return positionsCache.get(`${userAddress.toLowerCase()}-${pool}`) ?? null;
}

export function clearCustodyCache(): void {
  positionsCache.clear();
  positionsInFlight.clear();
}

/** Discover every position opened by this account since the configured deployment block. */
export async function fetchCustodyPositions(status: CustodyStatus, userAddress: string, pool: PoolQuote = 'USDC'): Promise<CustodyPosition[]> {
  const user = ethers.getAddress(userAddress);
  const poolId = poolForQuote(pool).id;
  const cacheKey = `${user.toLowerCase()}-${pool}`;
  const cached = positionsCache.get(cacheKey);
  if (cached) return cached;
  const pending = positionsInFlight.get(cacheKey);
  if (pending) return pending;

  const task = (async (): Promise<CustodyPosition[]> => {
    const custody = new ethers.Contract(status.address, CUSTODY_ABI, readProvider);
    const pm = new ethers.Contract(status.positionManager, POSITION_MANAGER_ABI, readProvider);
    const event = custody.interface.getEvent('PositionOpened');
    if (!event) throw new Error('Missing custody event ABI.');
    const topics = custody.interface.encodeFilterTopics(event, [null, user, poolId]);
    const end = await safeBlockNumber();
    const readers = buildLogReaders(status.address, topics);
    const ids: bigint[] = [];
    const logs = await getLogsWithFallback(readers, status.deploymentBlock, end);
    for (const log of logs) {
      const parsed = custody.interface.parseLog(log);
      if (!parsed) throw new Error('Unable to decode a custody position.');
      ids.push(parsed.args.tokenId as bigint);
    }
    const positions = await Promise.all(ids.map(async (tokenId): Promise<CustodyPosition | null> => {
      const position = await custody.position(tokenId);
      if (!same(position.owner, user)) return null;
      if (!matchesPool(position.key, poolId)) throw new Error('Custody position pool does not match its event.');
      const [liquidity, nftOwner] = await Promise.all([pm.getPositionLiquidity(tokenId), pm.ownerOf(tokenId)]);
      if (!same(nftOwner, status.address)) throw new Error('Custody no longer owns a recorded position.');
      return { tokenId, liquidity: BigInt(liquidity), tickLower: Number(position.tickLower), tickUpper: Number(position.tickUpper) };
    }));
    const filtered = positions.filter((p): p is CustodyPosition => p !== null);
    positionsCache.set(cacheKey, filtered);
    return filtered;
  })().finally(() => {
    positionsInFlight.delete(cacheKey);
  });

  positionsInFlight.set(cacheKey, task);
  return task;
}

export async function openCustodyPosition(signer: ethers.Signer, amountWeth: bigint, amountUsdc: bigint, range: TickRange, pool: PoolQuote = 'USDC'): Promise<string> {
  const selected = poolForQuote(pool);
  const status = await fetchCustodyStatus(pool);
  if (!status || !status.bonusConnected) throw new Error('Custody must be configured and connected to the hook before adding liquidity.');
  if (!isValidTickRange(range) || amountWeth < 0n || amountUsdc < 0n || amountWeth > MAX_UINT128 || amountUsdc > MAX_UINT128) throw new Error('Invalid range or deposit amount.');
  const state = new ethers.Contract(CONTRACT_ADDRESSES.stateView, ['function getSlot0(bytes32) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)'], readProvider);
  const slot = await custodyRead((p) => (state.connect(p) as ethers.Contract).getSlot0(selected.id));
  if (BigInt(slot.sqrtPriceX96) === 0n) throw new Error('The pool has not been initialized.');
  const baseFirst = same(selected.key.currency0, selected.base.address);
  const preview = previewAddLiquidity(amountWeth, amountUsdc, BigInt(slot.sqrtPriceX96), range, baseFirst);
  if (preview.safeLiquidity <= 0n || preview.safeLiquidity > MAX_UINT128) throw new Error('Invalid liquidity amount for this range.');
  const user = await signer.getAddress();
  const approvals = await Promise.all(([[selected.base.address, amountWeth], [selected.quote.address, amountUsdc]] as const).map(async ([token, amount]) => {
    const erc20 = new ethers.Contract(token, ERC20_ABI, signer);
    const [balance, currentAllowance] = await Promise.all([
      custodyRead((p) => (erc20.connect(p) as ethers.Contract).balanceOf(user)),
      custodyRead((p) => (erc20.connect(p) as ethers.Contract).allowance(user, status.address)),
    ]);
    if (BigInt(balance) < amount) throw new Error('A deposit maximum exceeds the connected wallet balance.');
    return { erc20, amount, allowance: BigInt(currentAllowance) };
  }));
  for (const { erc20, amount, allowance } of approvals) {
    if (amount === 0n) continue;
    if (allowance < amount) {
      if (allowance > 0n) await (await erc20.approve(status.address, 0)).wait();
      await (await erc20.approve(status.address, amount)).wait();
    }
  }
  const custody = new ethers.Contract(status.address, CUSTODY_ABI, signer);
  const key = [selected.key.currency0, selected.key.currency1, selected.key.fee, selected.key.tickSpacing, selected.key.hooks] as const;
  const max0 = baseFirst ? amountWeth : amountUsdc;
  const max1 = baseFirst ? amountUsdc : amountWeth;
  const deadline = Math.floor(Date.now() / 1000) + 1800;
  const request = await custody.openPosition.populateTransaction(
    key, range.tickLower, range.tickUpper, preview.safeLiquidity, max0, max1, deadline,
  );
  let gasEstimate: bigint | undefined;
  let estimateError: unknown;
  for (const { provider } of readProvider.providerConfigs) {
    try {
      gasEstimate = await provider.estimateGas({ ...request, from: user });
      break;
    } catch (error) {
      estimateError = error;
    }
  }
  if (gasEstimate === undefined) {
    const reason = estimateError instanceof Error ? estimateError.message : 'Network simulation failed.';
    throw new Error(`Liquidity simulation failed: ${reason}`);
  }
  let tx: ethers.ContractTransactionResponse;
  try {
    tx = await custody.openPosition(
      key, range.tickLower, range.tickUpper, preview.safeLiquidity, max0, max1, deadline,
      { gasLimit: (gasEstimate * 125n + 99n) / 100n },
    );
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'UNKNOWN_ERROR') {
      throw new Error('The wallet RPC rejected the liquidity transaction after a successful onchain simulation. Check the wallet network and RPC, then retry.');
    }
    throw error;
  }
  const receipt = await tx.wait();
  if (!receipt) throw new Error('Liquidity transaction was not mined.');
  clearCustodyCache();
  return receipt.hash;
}

/** Principal-based minimums protect withdrawals against pool price movement. */
export function custodyWithdrawalMinimums(liquidity: bigint, sqrtPrice: bigint, range: TickRange, slippageBps: number): [bigint, bigint] {
  if (!isValidTickRange(range) || liquidity < 0n || sqrtPrice <= 0n || !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 5000) throw new Error('Invalid withdrawal quote.');
  const sqrt = (tick: number) => BigInt(Math.floor(Math.sqrt(Math.pow(1.0001, tick)) * Number(Q96)));
  const a = sqrt(range.tickLower), b = sqrt(range.tickUpper);
  const amount0 = sqrtPrice <= a ? liquidity * Q96 * (b - a) / (b * a)
    : sqrtPrice >= b ? 0n : liquidity * Q96 * (b - sqrtPrice) / (b * sqrtPrice);
  const amount1 = sqrtPrice <= a ? 0n : sqrtPrice >= b ? liquidity * (b - a) / Q96 : liquidity * (sqrtPrice - a) / Q96;
  const keep = BigInt(10_000 - slippageBps);
  return [amount0 * keep / 10_000n, amount1 * keep / 10_000n];
}

export async function closeCustodyPosition(signer: ethers.Signer, tokenId: bigint, pool: PoolQuote = 'USDC'): Promise<string> {
  const poolId = poolForQuote(pool).id;
  const status = await fetchCustodyStatus(pool);
  if (!status) throw new Error('Custody is not configured.');
  const custodyRead = new ethers.Contract(status.address, CUSTODY_ABI, readProvider);
  const position = await custodyRead.position(tokenId);
  if (!same(position.owner, await signer.getAddress())) throw new Error('This custody position is not owned by the connected wallet.');
  if (!matchesPool(position.key, poolId)) throw new Error('This custody position belongs to a different pool.');
  const pm = new ethers.Contract(status.positionManager, POSITION_MANAGER_ABI, readProvider);
  const state = new ethers.Contract(CONTRACT_ADDRESSES.stateView, ['function getSlot0(bytes32) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)'], readProvider);
  const [liquidity, slot] = await Promise.all([pm.getPositionLiquidity(tokenId), state.getSlot0(poolId)]);
  const [min0, min1] = custodyWithdrawalMinimums(BigInt(liquidity), BigInt(slot.sqrtPriceX96), { tickLower: Number(position.tickLower), tickUpper: Number(position.tickUpper) }, UI_CONFIG.defaultSlippageBps);
  if (min0 > MAX_UINT128 || min1 > MAX_UINT128) throw new Error('Withdrawal minimum exceeds the contract limit.');
  const custody = new ethers.Contract(status.address, CUSTODY_ABI, signer);
  const tx = await custody.close(tokenId, min0, min1, Math.floor(Date.now() / 1000) + 1800);
  const receipt = await tx.wait();
  if (!receipt) throw new Error('Withdrawal transaction was not mined.');
  clearCustodyCache();
  return receipt.hash;
}

/** Query the LP pity bonus awarded to the user for this pool. */
export async function fetchUserLpBonus(userAddress: string, pool: PoolQuote = 'USDC'): Promise<number> {
  if (!userAddress || !CUSTODY_CONFIG.address) return 0;
  try {
    const poolId = poolForQuote(pool).id;
    const custody = new ethers.Contract(
      CUSTODY_CONFIG.address,
      ['function bonusOf(bytes32 poolId, address user) view returns (uint256)'],
      readProvider
    );
    const bonusWad = await custody.bonusOf(poolId, ethers.getAddress(userAddress));
    return Number(BigInt(bonusWad) / 10n ** 18n);
  } catch {
    return 0;
  }
}

/** Prefetch custody positions in the background to prime the cache. */
export async function prefetchCustodyPositions(userAddress: string, pool: PoolQuote = 'USDC'): Promise<CustodyPosition[]> {
  if (!userAddress) return [];
  const cached = getCachedCustodyPositions(userAddress, pool);
  if (cached) return cached;
  try {
    const status = await fetchCustodyStatus(pool);
    if (!status) return [];
    return await fetchCustodyPositions(status, userAddress, pool);
  } catch {
    return [];
  }
}

