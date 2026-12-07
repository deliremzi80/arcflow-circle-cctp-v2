import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CHAINS, resolveChain } from "../backend/chains.mjs";
import {
  FAST_FINALITY_THRESHOLD,
  STANDARD_FINALITY_THRESHOLD,
  buildBatchPayoutTx,
  buildCctpTx,
  buildPermitTypedData,
  formatAtomicToUsdc,
  parseUsdcToAtomic,
  quoteCctpTransfer,
} from "../backend/cctp.mjs";
import { functionSelector, keccak256 } from "../backend/crypto.mjs";
import { createArcFlowServer } from "../backend/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const SENDER = "0x71C7656EC7ab88b098defB751B7401B5f6d8976F";
const RECIPIENT = "0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199";
const RECIPIENT_2 = "0xdD2FD4581271e230360230F9337D5c0430Bf44C0";

test("Keccak-256 and Solidity function selectors match canonical Ethereum vectors", () => {
  assert.equal(
    keccak256(""),
    "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
  );
  assert.equal(functionSelector("transfer(address,uint256)"), "0xa9059cbb");
  assert.equal(
    functionSelector("permit(address,address,uint256,uint256,uint8,bytes32,bytes32)"),
    "0xd505accf"
  );
  assert.equal(
    functionSelector("disperseUSDC(address[],uint256[])").length,
    10
  );
});

test("ArcFlowRouter.sol contains required Solidity ^0.8.24 security guards and CCTP V2 hooks", async () => {
  const solPath = path.join(ROOT_DIR, "contracts", "ArcFlowRouter.sol");
  const source = await fs.readFile(solPath, "utf-8");

  assert.match(source, /pragma solidity \^0\.8\.24;/);
  for (const requiredSymbol of [
    "contract ArcFlowRouter",
    "IERC20Permit",
    "ITokenMessengerV2",
    "disperseUSDC(",
    "permitAndDisperseUSDC(",
    "bridgeUSDC(",
    "permitAndBridgeUSDC(",
    "depositForBurn(",
    "nonReentrant",
    "FeeOnTransferNotSupported",
    "ZeroAddress",
    "UnsupportedDomain",
    "PermitExpired",
    "InvalidIntentSignature",
    "supportedDomains[0] = true",
    "supportedDomains[2] = true",
    "supportedDomains[3] = true",
    "supportedDomains[6] = true",
    "supportedDomains[7] = true",
    "event USDCPayoutDispersed",
    "event CCTPV2BridgeInitiated",
    "event GaslessFeeCollected",
  ]) {
    assert.ok(source.includes(requiredSymbol), `Missing contract symbol: ${requiredSymbol}`);
  }
});

test("Chain registry maps all 5 Circle CCTP V2 domains accurately", () => {
  assert.equal(CHAINS.length, 5);
  assert.equal(resolveChain("ethereum")?.cctpDomain, 0);
  assert.equal(resolveChain("optimism")?.cctpDomain, 2);
  assert.equal(resolveChain("arbitrum")?.cctpDomain, 3);
  assert.equal(resolveChain("base")?.cctpDomain, 6);
  assert.equal(resolveChain("polygon")?.cctpDomain, 7);
  assert.equal(resolveChain(8453)?.key, "base");
  assert.equal(resolveChain(6)?.key, "base");
});

test("USDC atomic parser handles 6 decimals deterministically without float drift", () => {
  assert.equal(parseUsdcToAtomic("100"), 100_000_000n);
  assert.equal(parseUsdcToAtomic("12.345678"), 12_345_678n);
  assert.equal(formatAtomicToUsdc(12_345_678n), "12.345678");
  assert.equal(formatAtomicToUsdc(100_000_000n), "100");
  assert.throws(() => parseUsdcToAtomic("0"), /greater than zero/);
  assert.throws(() => parseUsdcToAtomic("-5"), /positive USDC/);
  assert.throws(() => parseUsdcToAtomic("1.1234567"), /up to 6 decimal/);
});

test("CCTP V2 quote differentiates Fast Transfer vs Standard Finality and Gasless sponsorship", () => {
  const fastGasless = quoteCctpTransfer({
    sourceChain: "base",
    destChain: "arbitrum",
    amountUsdc: "1000",
    finalityMode: "fast",
    gasless: true,
  });

  assert.equal(fastGasless.minFinalityThreshold, FAST_FINALITY_THRESHOLD);
  assert.equal(fastGasless.amounts.cctpMaxFeeAtomic, "100000"); // 0.1 USDC (1 bps)
  assert.equal(fastGasless.amounts.gaslessRelayerFeeUsdc, "0.06");
  assert.equal(fastGasless.amounts.totalUserDebitUsdc, "1000.06");
  assert.equal(fastGasless.amounts.estimatedReceiveUsdc, "999.9");

  const standardDirect = quoteCctpTransfer({
    sourceChain: "base",
    destChain: "arbitrum",
    amountUsdc: "1000",
    finalityMode: "standard",
    gasless: false,
  });

  assert.equal(standardDirect.minFinalityThreshold, STANDARD_FINALITY_THRESHOLD);
  assert.equal(standardDirect.amounts.cctpMaxFeeAtomic, "0");
  assert.equal(standardDirect.amounts.gaslessRelayerFeeUsdc, "0");
  assert.equal(standardDirect.amounts.estimatedReceiveUsdc, "1000");

  assert.throws(
    () =>
      quoteCctpTransfer({
        sourceChain: "base",
        destChain: "base",
        amountUsdc: "100",
      }),
    /must differ/
  );
});

test("EIP-2612 Permit typed data and CCTP/Batch calldata encode cleanly", () => {
  const permit = buildPermitTypedData({
    chain: "base",
    owner: SENDER,
    amountUsdc: "500",
    relayerFeeUsdc: "0.06",
    nonce: 3,
    deadline: 1893456000,
  });

  assert.equal(permit.primaryType, "Permit");
  assert.equal(permit.domain.chainId, 8453);
  assert.equal(permit.message.value, "500060000");
  assert.equal(permit.message.nonce, "3");
  assert.match(permit.hashes.domainSeparator, /^0x[0-9a-f]{64}$/);
  assert.match(permit.hashes.digest, /^0x[0-9a-f]{64}$/);

  const cctpBuilt = buildCctpTx({
    sourceChain: "base",
    destChain: "optimism",
    sender: SENDER,
    recipient: RECIPIENT,
    amountUsdc: "250",
    finalityMode: "fast",
    gasless: true,
  });

  assert.equal(cctpBuilt.tx.chainId, 8453);
  assert.equal(cctpBuilt.cctpParams.destinationDomain, 2);
  assert.ok(cctpBuilt.tx.data.startsWith("0x"));
  assert.equal(cctpBuilt.tx.data.length, 10 + 6 * 64);
  assert.ok(cctpBuilt.paymaster?.paymasterAndDataPreview);

  const batchBuilt = buildBatchPayoutTx({
    chain: "arbitrum",
    sender: SENDER,
    payouts: [
      { address: RECIPIENT, amountUsdc: "100" },
      { address: RECIPIENT_2, amountUsdc: "250.5" },
    ],
    gasless: true,
  });

  assert.equal(batchBuilt.summary.recipientCount, 2);
  assert.equal(batchBuilt.summary.totalPayoutUsdc, "350.5");
  assert.equal(batchBuilt.summary.totalUserDebitUsdc, "350.57");
  assert.ok(batchBuilt.tx.data.startsWith("0x"));
});

test("Deterministic ArcFlowRouter security invariant simulator enforces guards", () => {
  // Mirrors on-chain invariants in ArcFlowRouter.sol
  const routerState = {
    supportedDomains: new Set([0, 2, 3, 6, 7]),
    maxRelayerFeeBps: 100, // 1.00%
    locked: 1,
    balances: new Map([[SENDER, 5_000_000_000n]]),
  };

  function simulatePullExact(from, expected, actualReceived = expected) {
    if (routerState.locked !== 1) throw new Error("ReentrancyDetected");
    routerState.locked = 2;
    try {
      if (actualReceived !== expected) throw new Error("FeeOnTransferNotSupported");
      const bal = routerState.balances.get(from) || 0n;
      if (bal < expected) throw new Error("TransferFailed");
      routerState.balances.set(from, bal - expected);
    } finally {
      routerState.locked = 1;
    }
  }

  assert.throws(() => simulatePullExact(SENDER, 100_000_000n, 99_000_000n), /FeeOnTransferNotSupported/);
  assert.equal(routerState.locked, 1);

  simulatePullExact(SENDER, 1_000_000_000n);
  assert.equal(routerState.balances.get(SENDER), 4_000_000_000n);

  const maxFeeAllowed = (1_000_000_000n * BigInt(routerState.maxRelayerFeeBps)) / 10_000n;
  assert.ok(60_000n <= maxFeeAllowed);
  assert.ok(!routerState.supportedDomains.has(99));
});

test("HTTP API & static frontend end-to-end integration", async () => {
  const { server } = createArcFlowServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, "ok");
    assert.equal(health.supportedChains, 5);

    // 2. Chains
    const chainsRes = await fetch(`${baseUrl}/api/chains`);
    assert.equal(chainsRes.status, 200);
    const chainsData = await chainsRes.json();
    assert.equal(chainsData.chains.length, 5);

    // 3. Quote CCTP V2
    const quoteRes = await fetch(`${baseUrl}/api/quote-cctp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceChain: "base",
        destChain: "polygon",
        amountUsdc: "1500",
        finalityMode: "fast",
        gasless: true,
      }),
    });
    assert.equal(quoteRes.status, 200);
    const quote = await quoteRes.json();
    assert.equal(quote.destination.cctpDomain, 7);

    // 4. Build Permit Typed Data
    const permitRes = await fetch(`${baseUrl}/api/build-permit-typed-data`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chain: "base",
        owner: SENDER,
        amountUsdc: "1500",
        relayerFeeUsdc: "0.06",
      }),
    });
    assert.equal(permitRes.status, 200);
    const permit = await permitRes.json();
    assert.equal(permit.primaryType, "Permit");

    // 5. Build CCTP Tx
    const cctpTxRes = await fetch(`${baseUrl}/api/build-cctp-tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceChain: "base",
        destChain: "arbitrum",
        sender: SENDER,
        recipient: RECIPIENT,
        amountUsdc: "1500",
        finalityMode: "fast",
        gasless: true,
      }),
    });
    assert.equal(cctpTxRes.status, 200);
    const cctpTx = await cctpTxRes.json();
    assert.equal(cctpTx.mode, "gasless_eip2612_paymaster");

    // 6. Simulate Gasless Relay & verify history updates
    const relayRes = await fetch(`${baseUrl}/api/simulate-gasless-relay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "cctp",
        sourceChain: "base",
        destChain: "arbitrum",
        sender: SENDER,
        recipient: RECIPIENT,
        amountUsdc: "1500",
        finalityMode: "fast",
        gasless: true,
      }),
    });
    assert.equal(relayRes.status, 200);
    const relay = await relayRes.json();
    assert.equal(relay.receipt.status, "attestation_complete");
    assert.equal(relay.receipt.amountUsdc, "1500");

    const historyRes = await fetch(`${baseUrl}/api/history`);
    assert.equal(historyRes.status, 200);
    const history = await historyRes.json();
    assert.equal(history.count, 3);
    assert.equal(history.receipts[0].id, relay.receipt.id);

    // 7. Validation errors return 400 cleanly
    const badRes = await fetch(`${baseUrl}/api/quote-cctp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceChain: "base",
        destChain: "base",
        amountUsdc: "100",
      }),
    });
    assert.equal(badRes.status, 400);

    // 8. Static frontend assets load with 200
    for (const asset of ["/", "/app.css", "/app.js"]) {
      const assetRes = await fetch(`${baseUrl}${asset}`);
      assert.equal(assetRes.status, 200, `Failed to load ${asset}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
