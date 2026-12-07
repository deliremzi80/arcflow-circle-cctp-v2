# ArcFlow — Gasless Multichain USDC Payment & CCTP V2 Treasury Router

> **Circle Developer Bounties (DoraHacks — Track: Multichain USDC / CCTP V2 & Gasless UX)**  
> A production-oriented MVP enabling treasuries, DAOs, and fintech apps to execute **zero-native-gas batch USDC payouts** and **Circle CCTP V2 Fast/Standard cross-chain USDC transfers** across Ethereum, Base, Arbitrum, Optimism, and Polygon.

---

## Problem Statement

Corporate treasuries, Web3 payroll operators, and consumer payment apps face three recurring friction points when moving USDC across EVM networks:

1. **Native Gas Bootstrapping Friction**: Users holding USDC on Base, Arbitrum, or Optimism still need ETH or POL just to sign `approve()` and submit transactions.
2. **Fragmented Multi-Chain Payroll & Bridging**: Paying 50 contributors or rebalancing treasury liquidity across L2s requires multiple approvals, fragile third-party liquidity bridges (introducing wrapped-asset risk and slippage), and slow finality.
3. **Relayer Parameter-Tampering Risk**: Naive meta-transaction routers often rely on trusted relayers who could alter payout recipients or inflate sponsorship fees.

**ArcFlow** solves all three by combining:
- **EIP-2612 `permit` + EIP-712 `Intent` Binding** in [`ArcFlowRouter.sol`](contracts/ArcFlowRouter.sol) so gasless relayers/ERC-4337 Paymasters sponsor native gas, reimburse a bounded USDC fee, and cannot tamper with recipients, amounts, or destination domains.
- **Circle CCTP V2 (`TokenMessengerV2.depositForBurn`)** for native 1:1 USDC burn-and-mint across domains (`0` Ethereum, `2` OP Mainnet, `3` Arbitrum, `6` Base, `7` Polygon PoS), supporting both **Fast Transfer (`minFinalityThreshold = 1000`, ~12–20s)** and **Standard Finality (`2000`, 0 fast fee)**.
- **Atomic Batch Payroll (`disperseUSDC` / `permitAndDisperseUSDC`)** supporting up to 200 recipients in a single transaction with fee-on-transfer balance guards and reentrancy protection.

---

## Architecture Diagram

```mermaid
flowchart LR
    U["Treasury EOA / Safe"] -->|"1. Sign EIP-2612 Permit + EIP-712 Intent (0 Native Gas)"| UI["ArcFlow Web UI & API"]
    UI -->|"2. Quote CCTP V2 & Paymaster USDC Fee"| API["Node.js Zero-Dep Router API"]
    API -->|"3. Submit Relayed Tx / ERC-4337 UserOp"| R["ArcFlowRouter.sol"]
    R -->|"4a. Batch Payroll"| P["disperseUSDC / permitAndDisperseUSDC"]
    P -->|"Atomic USDC Transfers"| REC["Up to 200 Recipients"]
    R -->|"4b. Cross-Chain Burn"| TM["Circle TokenMessengerV2 (depositForBurn)"]
    TM -->|"Burn Native USDC + Emit Message"| IRIS["Circle Iris V2 Attestation API"]
    IRIS -->|"Attested Message (Fast ~14s / Standard)"| MT["Destination MessageTransmitterV2"]
    MT -->|"Mint Native 1:1 USDC"| DST["Destination Treasury / Recipient"]
```

---

## Circle SDK / API / CCTP V2 Integration Details

| Component | Integration Detail |
| :--- | :--- |
| **CCTP V2 Domains** | Ethereum (`0`), OP Mainnet (`2`), Arbitrum (`3`), Base (`6`), Polygon PoS (`7`) |
| **Burn Hook** | `ITokenMessengerV2.depositForBurn(amount, destinationDomain, mintRecipient, burnToken, destinationCaller, maxFee, minFinalityThreshold)` |
| **Finality Modes** | **Fast Transfer**: `minFinalityThreshold = 1000` (~12–20s attestation, bounded `maxFee` in USDC) · **Standard**: `2000` (0 fast fee) |
| **Iris V2 Attestation** | `https://iris-api.circle.com/v2/messages/{sourceDomainId}?transactionHash={txHash}` |
| **Gasless Approval** | Native USDC `IERC20Permit` (`permit(owner, spender, value, deadline, v, r, s)`) with front-run safe `try/catch` |
| **Intent Security** | `ArcFlowRouter` verifies EIP-712 `DisperseIntent` / `BridgeIntent` with per-user `nonces` & EIP-2 `s`-malleability checks |
| **Paymaster / Relayer Fee** | Bounded by `maxRelayerFeeBps` (hard cap 500 bps / 5%) and explicitly signed inside the user's intent |
| **Contract Safety Guards** | `nonReentrant` lock, `FeeOnTransferNotSupported` balance-delta check, `ZeroAddress`, `ZeroAmount`, `PermitExpired`, `UnsupportedDomain` |

---

## Repository Structure

```text
circle-usdc-mvp/
├── contracts/
│   ├── ArcFlowRouter.sol                  # Solidity ^0.8.24 gasless + CCTP V2 router
│   └── interfaces/
│       ├── IERC20Permit.sol               # ERC-20 + EIP-2612 interface
│       └── ITokenMessengerV2.sol          # Circle CCTP V2 TokenMessenger interface
├── backend/
│   ├── chains.mjs                         # Canonical CCTP V2 domains, USDC & gas models
│   ├── cctp.mjs                           # Quote engine, EIP-712 builder, ABI encoder, relay sim
│   ├── crypto.mjs                         # Zero-dep Keccak-256 & ABI serialization
│   └── server.mjs                         # HTTP REST API + static frontend server
├── frontend/
│   ├── index.html                         # Interactive dark/light fintech dashboard
│   ├── app.css                            # Responsive design system
│   └── app.js                             # Live quote, calldata/permit inspector, relay tracker
├── tests/
│   ├── arcflow.test.mjs                   # Node test suite (contract, unit, HTTP API, frontend)
│   └── ArcFlowRouter.t.sol                # Foundry Solidity test suite
├── foundry.toml                           # Foundry configuration (solc 0.8.24)
├── package.json                           # Zero external runtime dependencies (Node >= 22)
├── DEMO_SCRIPT.md                         # 2-minute DoraHacks walkthrough script
└── README.md
```

---

## Local Run Instructions

### Prerequisites
- **Node.js >= 22** (verified on Node `v24.13.0`) — zero `npm install` needed!
- *(Optional)* Foundry (`forge`) if you wish to compile/run [`tests/ArcFlowRouter.t.sol`](tests/ArcFlowRouter.t.sol).

### 1. Start the App & API Server
```bash
npm start
```
Open **http://127.0.0.1:3400** in your browser.

### 2. Run the Full Verification Test Suite
```bash
npm test
```

### 3. Example REST API Calls
```bash
# Health check
curl http://127.0.0.1:3400/api/health

# Get CCTP V2 Fast Transfer + Gasless USDC Paymaster quote
curl -X POST http://127.0.0.1:3400/api/quote-cctp \
  -H "Content-Type: application/json" \
  -d '{"sourceChain":"base","destChain":"arbitrum","amountUsdc":"1000","finalityMode":"fast","gasless":true}'

# Build EIP-2612 Permit typed data
curl -X POST http://127.0.0.1:3400/api/build-permit-typed-data \
  -H "Content-Type: application/json" \
  -d '{"chain":"base","owner":"0x71C7656EC7ab88b098defB751B7401B5f6d8976F","amountUsdc":"1000","relayerFeeUsdc":"0.06"}'

# Simulate gasless CCTP V2 relay
curl -X POST http://127.0.0.1:3400/api/simulate-gasless-relay \
  -H "Content-Type: application/json" \
  -d '{"mode":"cctp","sourceChain":"base","destChain":"arbitrum","sender":"0x71C7656EC7ab88b098defB751B7401B5f6d8976F","recipient":"0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199","amountUsdc":"1000","finalityMode":"fast","gasless":true}'
```

---

## DoraHacks Submission Checklist

- [x] **Smart Contract**: `contracts/ArcFlowRouter.sol` (`^0.8.24`) with `IERC20Permit`, `disperseUSDC`, `permitAndDisperseUSDC`, `bridgeUSDC`, `permitAndBridgeUSDC`, CCTP V2 `depositForBurn`, domain registry (`0, 2, 3, 6, 7`), fee-on-transfer / zero-address / reentrancy / EIP-2 signature guards.
- [x] **Backend API**: Zero-dependency Node server exposing `/api/health`, `/api/chains`, `/api/quote-cctp`, `/api/build-permit-typed-data`, `/api/build-cctp-tx`, `/api/build-batch-tx`, `/api/simulate-gasless-relay`, `/api/history`.
- [x] **Frontend UI**: Dark/light fintech UI with chain routing, Gasless Mode toggle, CCTP V2 Fast vs Standard finality selector, Batch USDC Payroll builder, ABI/EIP-2612 inspector, and live simulated relay receipts.
- [x] **Tests & Documentation**: Automated `npm test` suite, Foundry `ArcFlowRouter.t.sol`, Mermaid architecture diagram, and 2-minute `DEMO_SCRIPT.md`.
