/**
 * Canonical Circle CCTP V2 & USDC chain registry for ArcFlow.
 * Domain IDs follow Circle's Cross-Chain Transfer Protocol V2 specification:
 *   0 = Ethereum, 2 = OP Mainnet, 3 = Arbitrum, 6 = Base, 7 = Polygon PoS
 */

export const CHAINS = [
  {
    key: "base",
    name: "Base",
    shortName: "BASE",
    chainId: 8453,
    testnetChainId: 84532,
    cctpDomain: 6,
    nativeSymbol: "ETH",
    nativeGasUsd: 0.04,
    usdcGasSponsorshipFee: 0.06,
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    usdcName: "USD Coin",
    usdcVersion: "2",
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf6d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    arcFlowRouter: "0xA4cF100000000000000000000000000000008453",
    paymasterAddress: "0x4337000000000000000000000000000000008453",
    fastAttestationSeconds: 14,
    standardAttestationSeconds: 900,
    fastFeeBps: 1.0, // 0.01%
    explorerUrl: "https://basescan.org",
    color: "#0052FF",
  },
  {
    key: "arbitrum",
    name: "Arbitrum One",
    shortName: "ARB",
    chainId: 42161,
    testnetChainId: 421614,
    cctpDomain: 3,
    nativeSymbol: "ETH",
    nativeGasUsd: 0.05,
    usdcGasSponsorshipFee: 0.07,
    usdcAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    usdcName: "USD Coin",
    usdcVersion: "2",
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf6d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    arcFlowRouter: "0xA4cF100000000000000000000000000000042161",
    paymasterAddress: "0x4337000000000000000000000000000000042161",
    fastAttestationSeconds: 12,
    standardAttestationSeconds: 900,
    fastFeeBps: 1.0,
    explorerUrl: "https://arbiscan.io",
    color: "#28A0F0",
  },
  {
    key: "optimism",
    name: "OP Mainnet",
    shortName: "OP",
    chainId: 10,
    testnetChainId: 11155420,
    cctpDomain: 2,
    nativeSymbol: "ETH",
    nativeGasUsd: 0.04,
    usdcGasSponsorshipFee: 0.06,
    usdcAddress: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
    usdcName: "USD Coin",
    usdcVersion: "2",
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf6d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    arcFlowRouter: "0xA4cF100000000000000000000000000000000010",
    paymasterAddress: "0x4337000000000000000000000000000000000010",
    fastAttestationSeconds: 14,
    standardAttestationSeconds: 900,
    fastFeeBps: 1.0,
    explorerUrl: "https://optimistic.etherscan.io",
    color: "#FF0420",
  },
  {
    key: "ethereum",
    name: "Ethereum",
    shortName: "ETH",
    chainId: 1,
    testnetChainId: 11155111,
    cctpDomain: 0,
    nativeSymbol: "ETH",
    nativeGasUsd: 1.85,
    usdcGasSponsorshipFee: 2.1,
    usdcAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    usdcName: "USD Coin",
    usdcVersion: "2",
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf6d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    arcFlowRouter: "0xA4cF100000000000000000000000000000000001",
    paymasterAddress: "0x4337000000000000000000000000000000000001",
    fastAttestationSeconds: 20,
    standardAttestationSeconds: 960,
    fastFeeBps: 1.5,
    explorerUrl: "https://etherscan.io",
    color: "#627EEA",
  },
  {
    key: "polygon",
    name: "Polygon PoS",
    shortName: "MATIC",
    chainId: 137,
    testnetChainId: 80002,
    cctpDomain: 7,
    nativeSymbol: "POL",
    nativeGasUsd: 0.02,
    usdcGasSponsorshipFee: 0.04,
    usdcAddress: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    usdcName: "USD Coin",
    usdcVersion: "2",
    tokenMessengerV2: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf6d",
    messageTransmitterV2: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
    arcFlowRouter: "0xA4cF100000000000000000000000000000000137",
    paymasterAddress: "0x4337000000000000000000000000000000000137",
    fastAttestationSeconds: 18,
    standardAttestationSeconds: 480,
    fastFeeBps: 1.0,
    explorerUrl: "https://polygonscan.com",
    color: "#8247E5",
  },
];

export const CHAIN_BY_KEY = new Map(CHAINS.map((c) => [c.key, c]));
export const CHAIN_BY_ID = new Map(CHAINS.map((c) => [c.chainId, c]));
export const CHAIN_BY_DOMAIN = new Map(CHAINS.map((c) => [c.cctpDomain, c]));

export function resolveChain(identifier) {
  if (identifier === undefined || identifier === null) return null;
  if (typeof identifier === "number") {
    return CHAIN_BY_ID.get(identifier) || CHAIN_BY_DOMAIN.get(identifier) || null;
  }
  const normalized = String(identifier).trim().toLowerCase();
  if (CHAIN_BY_KEY.has(normalized)) return CHAIN_BY_KEY.get(normalized);
  if (/^\d+$/.test(normalized)) {
    const num = Number(normalized);
    return CHAIN_BY_ID.get(num) || CHAIN_BY_DOMAIN.get(num) || null;
  }
  return null;
}
