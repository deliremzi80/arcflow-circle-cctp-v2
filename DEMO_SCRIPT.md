# ArcFlow — 2-Minute DoraHacks Demo Script

**Goal**: Show how a treasury operator executes gasless batch USDC payroll and CCTP V2 Fast Transfers with zero native ETH/POL.

---

## 0:00 – 0:25 | The Problem & ArcFlow Overview
- **Screen**: Open `http://127.0.0.1:3400` showing the ArcFlow dashboard.
- **Narration**:
  > "Treasuries moving USDC across chains hit two walls: every user still needs native ETH or POL for gas, and multi-chain payroll means fragmented bridges and approvals. **ArcFlow** unifies EIP-2612 gasless permits, ERC-4337 USDC Paymaster sponsorship, and Circle CCTP V2 native burn-and-mint inside a single router."
- **Action**: Point out the 5 CCTP V2 domains (`ETH 0`, `OP 2`, `ARB 3`, `BASE 6`, `MATIC 7`) and toggle the Dark/Light theme button briefly.

## 0:25 – 1:05 | Gasless CCTP V2 Fast Transfer
- **Screen**: Stay on **CCTP V2 Bridge Router** tab (`Base (Domain 6)` → `Arbitrum One (Domain 3)`).
- **Action**:
  1. Click quick preset `1,000` USDC.
  2. Toggle **Fast (~14s)** vs **Standard (0 fee)** finality to show `minFinalityThreshold` switching between `1000` and `2000`, and `CCTP V2 Max Fee` updating live.
  3. Keep **Gasless Mode (EIP-2612 + Paymaster)** toggled **ON** — highlight `Paymaster Gas Fee: 0.06 USDC` and `Native Gas Saved`.
  4. Click **Build Calldata & EIP-2612 Permit**.
  5. Switch the right-hand **Transaction & Permit Inspector** tabs (`Calldata` → `EIP-2612` → `CCTP V2 / Paymaster`) to show exact ABI-encoded `bridgeUSDC` calldata and deterministic `keccak256` EIP-712 digests.
  6. Click **Simulate Gasless CCTP V2 Relay** — show the 3-step pipeline light up to `ATTESTED` and the new receipt appear under **Relay & Treasury Receipts**.

## 1:05 – 1:40 | Gasless Batch USDC Payroll
- **Screen**: Switch to **Batch USDC Payroll** tab.
- **Action**:
  1. Show the multi-recipient table (`Core Dev`, `Security Audit`, `Design Lead`), add a 4th contributor (`+ Add Recipient`), and watch `Total Payroll` + `Total Treasury Debit` update automatically.
  2. Click **Simulate Gasless Batch Payout** to execute an atomic `disperseUSDC` / `permitAndDisperseUSDC` simulation and verify the new confirmed batch receipt in the history list.

## 1:40 – 2:00 | Smart Contract Security & Wrap-Up
- **Screen**: Show `contracts/ArcFlowRouter.sol` and terminal output of `npm test`.
- **Narration**:
  > "Under the hood, `ArcFlowRouter.sol` binds every gasless permit to an EIP-712 `Intent` so relayers can't alter recipients or inflate fees, enforces fee-on-transfer balance-delta checks, reentrancy locks, and configurable CCTP V2 domain guards. Everything runs cleanly with zero external runtime dependencies—ready for Circle CCTP V2 production deployment."
