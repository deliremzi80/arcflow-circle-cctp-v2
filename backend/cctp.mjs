import { resolveChain } from "./chains.mjs";
import {
  addressToBytes32,
  deterministicTxHash,
  encodeAddress,
  encodeUint256,
  functionSelector,
  hexToBytes,
  isValidAddress,
  keccak256,
  pad32Hex,
} from "./crypto.mjs";

export const USDC_DECIMALS = 6;
export const ZERO_BYTES32 = `0x${"0".repeat(64)}`;
export const FAST_FINALITY_THRESHOLD = 1000;
export const STANDARD_FINALITY_THRESHOLD = 2000;

/**
 * Parses a decimal USDC string/number (up to 6 decimals) into atomic uint256 BigInt.
 */
export function parseUsdcToAtomic(value) {
  const str = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,6})?$/.test(str)) {
    throw new Error("Amount must be a positive USDC number with up to 6 decimal places");
  }
  const [whole, frac = ""] = str.split(".");
  const atomic = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  if (atomic <= 0n) {
    throw new Error("Amount must be greater than zero");
  }
  return atomic;
}

export function formatAtomicToUsdc(atomic) {
  const n = BigInt(atomic);
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function quoteCctpTransfer({
  sourceChain,
  destChain,
  amountUsdc,
  finalityMode = "fast",
  gasless = true,
}) {
  const src = resolveChain(sourceChain);
  const dst = resolveChain(destChain);
  if (!src) throw new Error(`Unsupported source chain: ${sourceChain}`);
  if (!dst) throw new Error(`Unsupported destination chain: ${destChain}`);
  if (src.key === dst.key) {
    throw new Error("Source and destination chains must differ for CCTP V2 bridging");
  }

  const amountAtomic = parseUsdcToAtomic(amountUsdc);
  const isFast = finalityMode !== "standard";
  const minFinalityThreshold = isFast ? FAST_FINALITY_THRESHOLD : STANDARD_FINALITY_THRESHOLD;

  // CCTP V2 Fast Transfer fee (bps) vs Standard Finality (0 protocol fee)
  const fastFeeAtomic = isFast
    ? (amountAtomic * BigInt(Math.round(src.fastFeeBps * 100))) / 1_000_000n
    : 0n;
  // Minimum 0.01 USDC maxFee buffer when fast transfer is active and amount >= 1 USDC
  const maxFeeAtomic = isFast ? (fastFeeAtomic > 10_000n ? fastFeeAtomic : amountAtomic > 20_000n ? 10_000n : 1n) : 0n;

  const relayerFeeAtomic = gasless ? parseUsdcToAtomic(src.usdcGasSponsorshipFee.toFixed(6)) : 0n;
  const totalDebitAtomic = amountAtomic + relayerFeeAtomic;
  const estimatedReceiveAtomic = amountAtomic > maxFeeAtomic ? amountAtomic - maxFeeAtomic : amountAtomic;

  const attestationEtaSeconds = isFast ? src.fastAttestationSeconds : src.standardAttestationSeconds;

  return {
    protocol: "Circle CCTP V2",
    route: `${src.name} (Domain ${src.cctpDomain}) -> ${dst.name} (Domain ${dst.cctpDomain})`,
    source: {
      key: src.key,
      name: src.name,
      chainId: src.chainId,
      cctpDomain: src.cctpDomain,
      usdcAddress: src.usdcAddress,
      tokenMessengerV2: src.tokenMessengerV2,
      arcFlowRouter: src.arcFlowRouter,
    },
    destination: {
      key: dst.key,
      name: dst.name,
      chainId: dst.chainId,
      cctpDomain: dst.cctpDomain,
      usdcAddress: dst.usdcAddress,
      messageTransmitterV2: dst.messageTransmitterV2,
    },
    finalityMode: isFast ? "fast" : "standard",
    minFinalityThreshold,
    attestationEtaSeconds,
    gasless: Boolean(gasless),
    amounts: {
      bridgeAmountUsdc: formatAtomicToUsdc(amountAtomic),
      bridgeAmountAtomic: amountAtomic.toString(),
      cctpMaxFeeUsdc: formatAtomicToUsdc(maxFeeAtomic),
      cctpMaxFeeAtomic: maxFeeAtomic.toString(),
      gaslessRelayerFeeUsdc: formatAtomicToUsdc(relayerFeeAtomic),
      gaslessRelayerFeeAtomic: relayerFeeAtomic.toString(),
      totalUserDebitUsdc: formatAtomicToUsdc(totalDebitAtomic),
      totalUserDebitAtomic: totalDebitAtomic.toString(),
      estimatedReceiveUsdc: formatAtomicToUsdc(estimatedReceiveAtomic),
      estimatedReceiveAtomic: estimatedReceiveAtomic.toString(),
      nativeGasSavedUsd: gasless ? src.nativeGasUsd : 0,
    },
    irisV2EndpointTemplate: `https://iris-api.circle.com/v2/messages/${src.cctpDomain}?transactionHash={txHash}`,
  };
}

export function buildPermitTypedData({
  chain,
  owner,
  spender,
  amountUsdc,
  relayerFeeUsdc = "0",
  nonce = 0,
  deadline,
}) {
  const resolved = resolveChain(chain);
  if (!resolved) throw new Error(`Unsupported chain: ${chain}`);
  if (!isValidAddress(owner)) throw new Error("Invalid owner address");
  const routerAddress = spender || resolved.arcFlowRouter;
  if (!isValidAddress(routerAddress)) throw new Error("Invalid spender address");

  const amountAtomic = parseUsdcToAtomic(amountUsdc);
  const feeAtomic = relayerFeeUsdc === "0" || relayerFeeUsdc === 0 ? 0n : parseUsdcToAtomic(relayerFeeUsdc);
  const totalValue = amountAtomic + feeAtomic;
  const permitDeadline = deadline ? Number(deadline) : Math.floor(Date.now() / 1000) + 1800;

  const domain = {
    name: resolved.usdcName,
    version: resolved.usdcVersion,
    chainId: resolved.chainId,
    verifyingContract: resolved.usdcAddress,
  };

  const types = {
    EIP712Domain: [
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
    ],
    Permit: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };

  const message = {
    owner,
    spender: routerAddress,
    value: totalValue.toString(),
    nonce: String(nonce),
    deadline: String(permitDeadline),
  };

  // Compute canonical EIP-712 hashes deterministically
  const domainTypeHash = keccak256(
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
  );
  const permitTypeHash = keccak256(
    "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"
  );

  const domainSeparator = keccak256(
    hexToBytes(
      domainTypeHash.slice(2) +
        keccak256(domain.name).slice(2) +
        keccak256(domain.version).slice(2) +
        encodeUint256(domain.chainId) +
        encodeAddress(domain.verifyingContract)
    )
  );

  const structHash = keccak256(
    hexToBytes(
      permitTypeHash.slice(2) +
        encodeAddress(owner) +
        encodeAddress(routerAddress) +
        encodeUint256(totalValue) +
        encodeUint256(nonce) +
        encodeUint256(permitDeadline)
    )
  );

  const digest = keccak256(
    hexToBytes("1901" + domainSeparator.slice(2) + structHash.slice(2))
  );

  return {
    primaryType: "Permit",
    types,
    domain,
    message,
    hashes: {
      domainTypeHash,
      permitTypeHash,
      domainSeparator,
      structHash,
      digest,
    },
  };
}

export function encodeBridgeUsdcCalldata({
  amountAtomic,
  destinationDomain,
  mintRecipientBytes32,
  destinationCallerBytes32 = ZERO_BYTES32,
  maxFeeAtomic,
  minFinalityThreshold,
}) {
  const selector = functionSelector(
    "bridgeUSDC(uint256,uint32,bytes32,bytes32,uint256,uint32)"
  );
  const payload =
    encodeUint256(amountAtomic) +
    encodeUint256(destinationDomain) +
    pad32Hex(mintRecipientBytes32) +
    pad32Hex(destinationCallerBytes32) +
    encodeUint256(maxFeeAtomic) +
    encodeUint256(minFinalityThreshold);

  return `${selector}${payload}`;
}

export function encodeDisperseUsdcCalldata({ recipients, amountsAtomic }) {
  const selector = functionSelector("disperseUSDC(address[],uint256[])");
  const len = recipients.length;
  // Two dynamic arrays: head offsets are 0x40 (64 bytes) and 0x40 + 32 + len*32
  const offsetRecipients = 64;
  const offsetAmounts = 64 + 32 + len * 32;

  let encoded = encodeUint256(offsetRecipients) + encodeUint256(offsetAmounts);
  encoded += encodeUint256(len);
  for (const addr of recipients) {
    encoded += encodeAddress(addr);
  }
  encoded += encodeUint256(len);
  for (const amt of amountsAtomic) {
    encoded += encodeUint256(amt);
  }
  return `${selector}${encoded}`;
}

export function buildCctpTx({
  sourceChain,
  destChain,
  sender,
  recipient,
  amountUsdc,
  finalityMode = "fast",
  gasless = true,
  nonce = 0,
  deadline,
}) {
  if (!isValidAddress(sender)) throw new Error("Invalid sender address");
  if (!isValidAddress(recipient)) throw new Error("Invalid recipient address");

  const quote = quoteCctpTransfer({
    sourceChain,
    destChain,
    amountUsdc,
    finalityMode,
    gasless,
  });

  const src = resolveChain(sourceChain);
  const mintRecipientBytes32 = addressToBytes32(recipient);
  const calldata = encodeBridgeUsdcCalldata({
    amountAtomic: quote.amounts.bridgeAmountAtomic,
    destinationDomain: quote.destination.cctpDomain,
    mintRecipientBytes32,
    destinationCallerBytes32: ZERO_BYTES32,
    maxFeeAtomic: quote.amounts.cctpMaxFeeAtomic,
    minFinalityThreshold: quote.minFinalityThreshold,
  });

  const permit = gasless
    ? buildPermitTypedData({
        chain: src.key,
        owner: sender,
        spender: src.arcFlowRouter,
        amountUsdc: quote.amounts.bridgeAmountUsdc,
        relayerFeeUsdc: quote.amounts.gaslessRelayerFeeUsdc,
        nonce,
        deadline,
      })
    : null;

  return {
    mode: gasless ? "gasless_eip2612_paymaster" : "standard_eoa",
    quote,
    tx: {
      chainId: src.chainId,
      from: sender,
      to: src.arcFlowRouter,
      value: "0x0",
      data: calldata,
      functionSignature: "bridgeUSDC(uint256,uint32,bytes32,bytes32,uint256,uint32)",
      selector: calldata.slice(0, 10),
    },
    cctpParams: {
      amount: quote.amounts.bridgeAmountAtomic,
      destinationDomain: quote.destination.cctpDomain,
      mintRecipient: mintRecipientBytes32,
      burnToken: src.usdcAddress,
      destinationCaller: ZERO_BYTES32,
      maxFee: quote.amounts.cctpMaxFeeAtomic,
      minFinalityThreshold: quote.minFinalityThreshold,
    },
    permitTypedData: permit,
    paymaster: gasless
      ? {
          address: src.paymasterAddress,
          sponsorshipToken: src.usdcAddress,
          sponsorshipFeeUsdc: quote.amounts.gaslessRelayerFeeUsdc,
          nativeGasCoveredUsd: src.nativeGasUsd,
          paymasterAndDataPreview: `${src.paymasterAddress}${encodeAddress(src.usdcAddress)}${encodeUint256(
            quote.amounts.gaslessRelayerFeeAtomic
          )}`,
        }
      : null,
  };
}

export function buildBatchPayoutTx({
  chain,
  sender,
  payouts,
  gasless = true,
  nonce = 0,
  deadline,
}) {
  const resolved = resolveChain(chain);
  if (!resolved) throw new Error(`Unsupported chain: ${chain}`);
  if (!isValidAddress(sender)) throw new Error("Invalid sender address");
  if (!Array.isArray(payouts) || payouts.length === 0) {
    throw new Error("At least one payout recipient is required");
  }
  if (payouts.length > 200) {
    throw new Error("Batch exceeds MAX_BATCH_SIZE (200)");
  }

  const recipients = [];
  const amountsAtomic = [];
  let totalAtomic = 0n;

  for (let i = 0; i < payouts.length; i++) {
    const item = payouts[i];
    if (!item || !isValidAddress(item.address)) {
      throw new Error(`Invalid recipient address at row ${i + 1}`);
    }
    const amt = parseUsdcToAtomic(item.amountUsdc);
    recipients.push(item.address);
    amountsAtomic.push(amt);
    totalAtomic += amt;
  }

  const relayerFeeAtomic = gasless ? parseUsdcToAtomic(resolved.usdcGasSponsorshipFee.toFixed(6)) : 0n;
  const calldata = encodeDisperseUsdcCalldata({ recipients, amountsAtomic });
  const totalUsdc = formatAtomicToUsdc(totalAtomic);
  const feeUsdc = formatAtomicToUsdc(relayerFeeAtomic);

  const permit = gasless
    ? buildPermitTypedData({
        chain: resolved.key,
        owner: sender,
        spender: resolved.arcFlowRouter,
        amountUsdc: totalUsdc,
        relayerFeeUsdc: feeUsdc,
        nonce,
        deadline,
      })
    : null;

  return {
    chain: {
      key: resolved.key,
      name: resolved.name,
      chainId: resolved.chainId,
      usdcAddress: resolved.usdcAddress,
      arcFlowRouter: resolved.arcFlowRouter,
    },
    gasless: Boolean(gasless),
    summary: {
      recipientCount: recipients.length,
      totalPayoutUsdc: totalUsdc,
      totalPayoutAtomic: totalAtomic.toString(),
      gaslessRelayerFeeUsdc: feeUsdc,
      totalUserDebitUsdc: formatAtomicToUsdc(totalAtomic + relayerFeeAtomic),
      nativeGasSavedUsd: gasless ? resolved.nativeGasUsd : 0,
    },
    tx: {
      chainId: resolved.chainId,
      from: sender,
      to: resolved.arcFlowRouter,
      value: "0x0",
      data: calldata,
      functionSignature: "disperseUSDC(address[],uint256[])",
      selector: calldata.slice(0, 10),
    },
    permitTypedData: permit,
  };
}

export class RelayHistoryStore {
  constructor() {
    this.items = [
      {
        id: "rcp_seed_01",
        type: "cctp_v2_bridge",
        timestamp: "2026-12-07T10:15:00.000Z",
        sourceChain: "base",
        sourceChainName: "Base",
        destChain: "arbitrum",
        destChainName: "Arbitrum One",
        sourceDomain: 6,
        destDomain: 3,
        sender: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F",
        recipient: "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199",
        amountUsdc: "2500",
        relayerFeeUsdc: "0.06",
        cctpMaxFeeUsdc: "0.25",
        finalityMode: "fast",
        gasless: true,
        status: "minted",
        sourceTxHash: deterministicTxHash("seed-base-arb-burn"),
        destTxHash: deterministicTxHash("seed-base-arb-mint"),
        attestationHash: deterministicTxHash("seed-base-arb-iris"),
        irisEndpoint:
          "https://iris-api.circle.com/v2/messages/6?transactionHash=" +
          deterministicTxHash("seed-base-arb-burn"),
      },
      {
        id: "rcp_seed_02",
        type: "batch_payout",
        timestamp: "2026-12-07T10:32:00.000Z",
        sourceChain: "optimism",
        sourceChainName: "OP Mainnet",
        destChain: "optimism",
        destChainName: "OP Mainnet",
        sourceDomain: 2,
        destDomain: 2,
        sender: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F",
        recipientCount: 4,
        amountUsdc: "4850",
        relayerFeeUsdc: "0.06",
        cctpMaxFeeUsdc: "0",
        finalityMode: "instant",
        gasless: true,
        status: "confirmed",
        sourceTxHash: deterministicTxHash("seed-op-batch-payout"),
        destTxHash: null,
        attestationHash: null,
        irisEndpoint: null,
      },
    ];
  }

  simulateRelay(payload) {
    const mode = payload.mode === "batch" ? "batch" : "cctp";
    const now = new Date().toISOString();
    const seed = `${now}:${mode}:${payload.sender}:${payload.amountUsdc || ""}:${Math.random()}`;

    if (mode === "batch") {
      const built = buildBatchPayoutTx({
        chain: payload.sourceChain || payload.chain || "base",
        sender: payload.sender,
        payouts: payload.payouts,
        gasless: payload.gasless !== false,
      });
      const sourceTxHash = deterministicTxHash(`batch:${seed}`);
      const receipt = {
        id: `rcp_${Date.now().toString(36)}`,
        type: "batch_payout",
        timestamp: now,
        sourceChain: built.chain.key,
        sourceChainName: built.chain.name,
        destChain: built.chain.key,
        destChainName: built.chain.name,
        sourceDomain: resolveChain(built.chain.key).cctpDomain,
        destDomain: resolveChain(built.chain.key).cctpDomain,
        sender: payload.sender,
        recipientCount: built.summary.recipientCount,
        amountUsdc: built.summary.totalPayoutUsdc,
        relayerFeeUsdc: built.summary.gaslessRelayerFeeUsdc,
        cctpMaxFeeUsdc: "0",
        finalityMode: "instant",
        gasless: built.gasless,
        status: "confirmed",
        sourceTxHash,
        destTxHash: null,
        attestationHash: null,
        irisEndpoint: null,
        calldataPreview: built.tx.data.slice(0, 74) + "...",
      };
      this.items.unshift(receipt);
      if (this.items.length > 50) this.items.pop();
      return { receipt, built };
    }

    const built = buildCctpTx({
      sourceChain: payload.sourceChain,
      destChain: payload.destChain,
      sender: payload.sender,
      recipient: payload.recipient,
      amountUsdc: payload.amountUsdc,
      finalityMode: payload.finalityMode || "fast",
      gasless: payload.gasless !== false,
    });

    const sourceTxHash = deterministicTxHash(`burn:${seed}`);
    const attestationHash = deterministicTxHash(`iris:${seed}`);
    const destTxHash = deterministicTxHash(`mint:${seed}`);

    const receipt = {
      id: `rcp_${Date.now().toString(36)}`,
      type: "cctp_v2_bridge",
      timestamp: now,
      sourceChain: built.quote.source.key,
      sourceChainName: built.quote.source.name,
      destChain: built.quote.destination.key,
      destChainName: built.quote.destination.name,
      sourceDomain: built.quote.source.cctpDomain,
      destDomain: built.quote.destination.cctpDomain,
      sender: payload.sender,
      recipient: payload.recipient,
      amountUsdc: built.quote.amounts.bridgeAmountUsdc,
      relayerFeeUsdc: built.quote.amounts.gaslessRelayerFeeUsdc,
      cctpMaxFeeUsdc: built.quote.amounts.cctpMaxFeeUsdc,
      finalityMode: built.quote.finalityMode,
      attestationEtaSeconds: built.quote.attestationEtaSeconds,
      gasless: built.quote.gasless,
      status: "attestation_complete",
      sourceTxHash,
      destTxHash,
      attestationHash,
      irisEndpoint: `https://iris-api.circle.com/v2/messages/${built.quote.source.cctpDomain}?transactionHash=${sourceTxHash}`,
      calldataPreview: built.tx.data.slice(0, 74) + "...",
    };

    this.items.unshift(receipt);
    if (this.items.length > 50) this.items.pop();
    return { receipt, built };
  }

  list() {
    return this.items;
  }
}
