import fs from 'node:fs';
import { ethers } from 'ethers';
const root = new URL('../../', import.meta.url);
const path = (p) => new URL(p, root);
const manifest = JSON.parse(fs.readFileSync(path('deployments/sepolia-custody-2026-11-27.json')));
const plan = JSON.parse(fs.readFileSync(path('deployments/sepolia-pool-plan-2026-11-27.json')));
const journalPath = path('deployments/sepolia-pools-2026-11-27.json');
const journal = fs.existsSync(journalPath) ? JSON.parse(fs.readFileSync(journalPath)) : { chainId:11155111, transactions:[], pools:[] };
const save = () => fs.writeFileSync(journalPath, JSON.stringify(journal,null,2)+'\n');
const env = {};
for (const line of fs.readFileSync(path('contracts/.env'),'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if(m) env[m[1]]=m[2].replace(/^['"]|['"]$/g,'');
}
const provider = new ethers.JsonRpcProvider('https://ethereum-sepolia-rpc.publicnode.com');
const keyType='tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';
try {
  if(await provider.send('eth_chainId',[])!=='0xaa36a7') throw Error('Wrong chain');
  const wallet=new ethers.Wallet(env.PRIVATE_KEY.startsWith('0x')?env.PRIVATE_KEY:'0x'+env.PRIVATE_KEY,provider);
  if(wallet.address.toLowerCase()!==manifest.owner.toLowerCase()) throw Error('Wrong owner');
  const signer=new ethers.NonceManager(wallet);
  const hook=new ethers.Contract(manifest.contracts.hook,[`function authorizePool(${keyType},address,int24,uint32)`,`function poolConfigs(bytes32) view returns(bool authorized,address curator,int24 targetTick,uint32 lastRebalanceTime,uint8 pricingTier,uint8 baseTokenIndex,uint128 minQualifyingSwap,uint32 lastVerifiedBlock,uint32 lockBlocks,bytes32 benchmarkPoolId)`],signer);
  const manager=new ethers.Contract(manifest.poolManager,[`function initialize(${keyType},uint160) returns(int24)`],signer);
  const state=new ethers.Contract('0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c',['function getSlot0(bytes32) view returns(uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)','function getLiquidity(bytes32) view returns(uint128)'],provider);
  const custody=new ethers.Contract(manifest.contracts.custody,[`function openPosition(${keyType},int24,int24,uint128,uint128,uint128,uint256) returns(uint256)`,'event PositionOpened(uint256 indexed tokenId,address indexed owner,bytes32 indexed poolId)'],signer);
  const tokenAbi=['function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)','function balanceOf(address) view returns(uint256)'];
  async function send(label, method, args) {
    const previous=journal.transactions.find(t=>t.label===label);
    if(previous){const receipt=await provider.getTransactionReceipt(previous.hash);if(receipt?.status===1)return receipt;throw Error('Existing transaction requires inspection: '+previous.hash);}
    const estimate=await method.estimateGas(...args);
    const tx=await method(...args,{gasLimit:estimate*130n/100n});
    journal.transactions.push({label,hash:tx.hash,status:'pending'});save();console.log(label,tx.hash);
    const receipt=await tx.wait();
    Object.assign(journal.transactions.at(-1),{status:receipt.status,block:receipt.blockNumber});save();
    if(receipt.status!==1)throw Error('Transaction reverted: '+tx.hash);
    return receipt;
  }
  const Q=1n<<96n;
  const sqrtAt=t=>BigInt(Math.floor(Math.sqrt(1.0001**t)*Number(Q)));
  for(const p of plan.pools){
    if(journal.pools.some(x=>x.poolId===p.poolId))continue;
    const cfg=await hook.poolConfigs(p.poolId);
    if(!cfg.authorized)await send(p.name+' authorize',hook.authorizePool,[p.poolKey,wallet.address,p.targetTick,1]);
    let slot=await state.getSlot0(p.poolId);
    if(slot.sqrtPriceX96===0n)await send(p.name+' initialize',manager.initialize,[p.poolKey,BigInt(p.sqrtPriceX96)]);
    slot=await state.getSlot0(p.poolId);
    if(slot.sqrtPriceX96!==BigInt(p.sqrtPriceX96))throw Error('Pool price changed before seeding');
    const a=sqrtAt(p.tickLower),b=sqrtAt(p.tickUpper),price=BigInt(p.sqrtPriceX96);
    const amount0=BigInt(p.amountWethMax),amount1=BigInt(p.amountOther);
    const l0=amount0*price*b/((b-price)*Q),l1=amount1*Q/(price-a);
    let liquidity=l0<l1?l0:l1;liquidity-=liquidity/1000000n+1n;
    for(const [address,amount]of [[p.poolKey[0],amount0],[p.poolKey[1],amount1]]){
      const token=new ethers.Contract(address,tokenAbi,signer);
      if(await token.balanceOf(wallet.address)<amount)throw Error('Insufficient seed balance');
      const allowance=await token.allowance(wallet.address,manifest.contracts.custody);
      if(allowance<amount){if(allowance>0n)await send(p.name+' reset '+address,token.approve,[manifest.contracts.custody,0]);await send(p.name+' approve '+address,token.approve,[manifest.contracts.custody,amount]);}
    }
    const receipt=await send(p.name+' seed',custody.openPosition,[p.poolKey,p.tickLower,p.tickUpper,liquidity,amount0,amount1,Math.floor(Date.now()/1000)+1800]);
    let tokenId;
    for(const log of receipt.logs){try{if(log.address.toLowerCase()!==manifest.contracts.custody.toLowerCase())continue;const e=custody.interface.parseLog(log);if(e?.name==='PositionOpened')tokenId=e.args.tokenId.toString()}catch{}}
    const active=await state.getLiquidity(p.poolId);
    if(active===0n||!tokenId)throw Error('Seed verification failed');
    journal.pools.push({name:p.name,poolId:p.poolId,tokenId,liquidity:active.toString(),sqrtPriceX96:p.sqrtPriceX96,transactionHash:receipt.hash});save();console.log(p.name,'verified position',tokenId);
  }
} catch(e){console.error('Pool operation failed:',e.shortMessage||e.message);process.exitCode=1}finally{provider.destroy()}
