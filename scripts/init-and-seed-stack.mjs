import fs from 'node:fs';
import { ethers } from 'ethers';

const root = new URL('../../', import.meta.url);
const path = (p) => new URL(p, root);

const stack = JSON.parse(fs.readFileSync(path('deployments/sepolia-stack-2026-11-27-final.json')));
const journalPath = path('deployments/sepolia-pools-2026-11-27-final.json');
const journal = fs.existsSync(journalPath)
  ? JSON.parse(fs.readFileSync(journalPath))
  : { chainId: 11155111, transactions: [], pools: [] };
const save = () => fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2) + '\n');

const env = {};
for (const line of fs.readFileSync(path('contracts/.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}

const rpcUrl = env.SEPOLIA_RPC || 'https://eth-sepolia.g.alchemy.com/v2/alch_WPuXBVjfDwgOJxNTW1rj4';
const provider = new ethers.JsonRpcProvider(rpcUrl);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const keyType = 'tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';

const hookAddress = stack.contracts.hook;
const custodyAddress = stack.contracts.custody;
const ledgerAddress = stack.contracts.ledger;
const poolManagerAddress = stack.dependencies.poolManager;
const stateViewAddress = '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c';

const usdcAddress = stack.tokens.usdc;
const wethAddress = stack.tokens.weth;
const pepeAddress = stack.tokens.pepe;

const poolsPlan = [
  {
    name: 'WETH/USDC',
    poolKey: [wethAddress, usdcAddress, 8388608, 60, hookAddress],
    poolId: '0x5cef25ae6976e35ab0e613bd1b5f3d2501973eb32617b04498d84dbbfe233ea1',
    sqrtPriceX96: '137227202865029797602485',
    targetTick: -265338,
    tickLower: -887220,
    tickUpper: 887220,
    amount0Max: '100000000000000000000', // 100 WETH
    amount1Max: '300000000',             // 300 USDC
    lockBlocks: 1,
    tier: 1,
  },
  {
    name: 'WETH/PEPE',
    poolKey: [wethAddress, pepeAddress, 8388608, 60, hookAddress],
    poolId: '0x0bdae5ab19e673e7ef6f7bbb93c2c4fe49f030b07fb223daef6b004a9b351a0c',
    sqrtPriceX96: '177159557114295710296101716160',
    targetTick: 16095,
    tickLower: -887220,
    tickUpper: 887220,
    amount0Max: '100000000000000000000', // 100 WETH
    amount1Max: '500000000000000000000', // 500 PEPE
    lockBlocks: 1,
    tier: 3,
  },
];

async function main() {
  const chainId = await provider.send('eth_chainId', []);
  if (chainId !== '0xaa36a7') throw Error('Wrong chain: expected Sepolia');

  const privateKey = env.PRIVATE_KEY.startsWith('0x') ? env.PRIVATE_KEY : '0x' + env.PRIVATE_KEY;
  const wallet = new ethers.Wallet(privateKey, provider);
  console.log('Deployer / Owner address:', wallet.address);

  const hook = new ethers.Contract(
    hookAddress,
    [
      `function authorizePool(${keyType},address,int24,uint32)`,
      `function setPoolPricing(${keyType},uint8,uint8,${keyType},address)`,
      `function setWethUsdcPool(${keyType})`,
      `function wethUsdcKey() view returns(${keyType})`,
      'function poolConfigs(bytes32) view returns(bool authorized,address curator,int24 targetTick,uint32 lastRebalanceTime,uint8 pricingTier,uint8 baseTokenIndex,uint128 minQualifyingSwap,uint32 lastVerifiedBlock,uint32 lockBlocks,bytes32 benchmarkPoolId)',
    ],
    wallet
  );

  const manager = new ethers.Contract(
    poolManagerAddress,
    [`function initialize(${keyType},uint160) returns(int24)`],
    wallet
  );

  const ledger = new ethers.Contract(
    ledgerAddress,
    [
      'function setRate(bytes32 poolId, uint128 rateWad) external',
      'function poolSettings(bytes32) view returns (uint128 rateWad, uint64 epoch, bool paused)',
    ],
    wallet
  );

  const state = new ethers.Contract(
    stateViewAddress,
    [
      'function getSlot0(bytes32) view returns(uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)',
      'function getLiquidity(bytes32) view returns(uint128)',
    ],
    provider
  );

  const custody = new ethers.Contract(
    custodyAddress,
    [
      `function openPosition(${keyType},int24,int24,uint128,uint128,uint128,uint256) returns(uint256)`,
      'event PositionOpened(uint256 indexed tokenId,address indexed owner,bytes32 indexed poolId)',
    ],
    wallet
  );

  const tokenAbi = [
    'function allowance(address,address) view returns(uint256)',
    'function approve(address,uint256) returns(bool)',
    'function balanceOf(address) view returns(uint256)',
    'function mint(address,uint256) returns(bool)',
  ];

  async function send(label, fn, args) {
    const prev = journal.transactions.find((t) => t.label === label);
    if (prev) {
      const receipt = await provider.getTransactionReceipt(prev.hash);
      if (receipt?.status === 1) {
        console.log(`[Already Confirmed] ${label} -> ${prev.hash}`);
        return receipt;
      }
    }

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const feeData = await provider.getFeeData();
        const maxFeePerGas = (feeData.maxFeePerGas || feeData.gasPrice || 2000000000n) * 150n / 100n + 1000000000n;
        const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ? (feeData.maxPriorityFeePerGas * 150n / 100n + 1000000000n) : 1500000000n;

        console.log(`[Sending] ${label} (attempt ${attempt})...`);
        let gasLimit = 500000n;
        try {
          const estimate = await fn.estimateGas(...args);
          gasLimit = (estimate * 150n) / 100n;
        } catch (e) {
          console.warn(`  Gas estimate failed for ${label}, using default ${gasLimit}:`, e.message);
        }

        const tx = await fn(...args, { gasLimit, maxFeePerGas, maxPriorityFeePerGas });
        journal.transactions.push({ label, hash: tx.hash, status: 'pending' });
        save();
        console.log(`  Tx sent: ${tx.hash}, waiting for confirmation...`);

        const receipt = await tx.wait(1);
        Object.assign(journal.transactions.at(-1), {
          status: receipt.status,
          block: receipt.blockNumber,
          gasUsed: receipt.gasUsed.toString(),
        });
        save();

        if (receipt.status !== 1) {
          throw Error(`Transaction reverted: ${tx.hash}`);
        }
        console.log(`  Confirmed in block ${receipt.blockNumber} (gasUsed: ${receipt.gasUsed})`);
        await sleep(3000);
        return receipt;
      } catch (err) {
        console.warn(`  Attempt ${attempt} failed: ${err.message}`);
        if (attempt === 3) throw err;
        await sleep(4000);
      }
    }
  }

  // Check PEPE balance and mint if needed
  const pepeContract = new ethers.Contract(pepeAddress, tokenAbi, wallet);
  const pepeBal = await pepeContract.balanceOf(wallet.address);
  console.log('Current PEPE balance:', pepeBal.toString());
  if (pepeBal < 500n * 10n**18n) {
    await send('Mint PEPE for seeding', pepeContract.mint, [wallet.address, 10000n * 10n**18n]);
  }

  const Q = 1n << 96n;
  const sqrtAt = (t) => BigInt(Math.floor(Math.sqrt(1.0001 ** t) * Number(Q)));

  for (const p of poolsPlan) {
    console.log(`\n================ Processing ${p.name} (${p.poolId}) ================`);

    // 1. Authorize pool on Hook
    const cfg = await hook.poolConfigs(p.poolId);
    if (!cfg.authorized) {
      await send(`${p.name} authorizePool`, hook.authorizePool, [
        p.poolKey,
        wallet.address,
        p.targetTick,
        p.lockBlocks,
      ]);
    } else {
      console.log(`${p.name} already authorized on hook.`);
    }

    // 2. Initialize pool on PoolManager
    let slot = await state.getSlot0(p.poolId);
    if (slot.sqrtPriceX96 === 0n) {
      await send(`${p.name} manager.initialize`, manager.initialize, [
        p.poolKey,
        BigInt(p.sqrtPriceX96),
      ]);
    } else {
      console.log(`${p.name} already initialized on PoolManager at sqrtPriceX96:`, slot.sqrtPriceX96.toString());
    }

    // 3. For Tier 3 pool (WETH/PEPE), set pricing if needed
    if (p.tier === 3) {
      const canonicalKey = await hook.wethUsdcKey();
      if (!canonicalKey || canonicalKey[4] === ethers.ZeroAddress) {
        await send('Set canonical WETH/USDC pool', hook.setWethUsdcPool, [poolsPlan[0].poolKey]);
      }
      const updatedCfg = await hook.poolConfigs(p.poolId);
      if (updatedCfg.pricingTier !== 3) {
        // baseToken is PEPE, benchmark is WETH/PEPE pool itself where PEPE is currency1 (index 1)
        await send(`${p.name} setPoolPricing`, hook.setPoolPricing, [
          p.poolKey,
          3, // TIER_ANCHOR_WETH
          1, // PEPE is currency1
          p.poolKey,
          pepeAddress,
        ]);
      } else {
        console.log(`${p.name} pricing tier already set to 3.`);
      }
    }

    // 4. Set LP pity rate on Ledger
    const ledgerSettings = await ledger.poolSettings(p.poolId);
    const targetRateWad = 10000000000000000n; // 1e16 wad = 0.01 pt / $
    if (ledgerSettings.rateWad === 0n) {
      await send(`${p.name} ledger.setRate`, ledger.setRate, [p.poolId, targetRateWad]);
    } else {
      console.log(`${p.name} LP pity rate already set to:`, ledgerSettings.rateWad.toString());
    }

    // 5. Seed initial liquidity via custody
    const currentLiquidity = await state.getLiquidity(p.poolId);
    if (currentLiquidity === 0n) {
      const a = sqrtAt(p.tickLower);
      const b = sqrtAt(p.tickUpper);
      const price = BigInt(p.sqrtPriceX96);
      const amount0 = BigInt(p.amount0Max);
      const amount1 = BigInt(p.amount1Max);
      const l0 = (amount0 * price * b) / ((b - price) * Q);
      const l1 = (amount1 * Q) / (price - a);
      let liquidity = l0 < l1 ? l0 : l1;
      liquidity -= liquidity / 1000000n + 1n;

      console.log(`Seeding ${p.name} with target liquidity: ${liquidity}`);

      // Approvals
      for (const [tokenAddr, maxAmt] of [
        [p.poolKey[0], amount0],
        [p.poolKey[1], amount1],
      ]) {
        const token = new ethers.Contract(tokenAddr, tokenAbi, wallet);
        const bal = await token.balanceOf(wallet.address);
        if (bal < maxAmt) throw Error(`Insufficient balance for ${tokenAddr}: has ${bal}, needs ${maxAmt}`);
        const currentAllowance = await token.allowance(wallet.address, custodyAddress);
        if (currentAllowance < maxAmt) {
          if (currentAllowance > 0n) {
            await send(`${p.name} reset allowance ${tokenAddr}`, token.approve, [custodyAddress, 0]);
          }
          await send(`${p.name} approve allowance ${tokenAddr}`, token.approve, [custodyAddress, maxAmt]);
        }
      }

      const deadline = Math.floor(Date.now() / 1000) + 3600;
      const receipt = await send(`${p.name} custody.openPosition`, custody.openPosition, [
        p.poolKey,
        p.tickLower,
        p.tickUpper,
        liquidity,
        amount0,
        amount1,
        deadline,
      ]);

      let tokenId;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== custodyAddress.toLowerCase()) continue;
        try {
          const parsed = custody.interface.parseLog(log);
          if (parsed?.name === 'PositionOpened') {
            tokenId = parsed.args.tokenId.toString();
          }
        } catch {}
      }

      const activeLiquidity = await state.getLiquidity(p.poolId);
      console.log(`Seeded! Active liquidity: ${activeLiquidity}, Token ID: ${tokenId}`);

      journal.pools.push({
        name: p.name,
        poolId: p.poolId,
        tokenId,
        liquidity: activeLiquidity.toString(),
        sqrtPriceX96: p.sqrtPriceX96,
        transactionHash: receipt.hash,
      });
      save();
    } else {
      console.log(`${p.name} already has active liquidity:`, currentLiquidity.toString());
    }
  }

  console.log('\n=== POOL INITIALIZATION AND SEEDING COMPLETE ===');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Execution failed:', err);
    process.exit(1);
  });
