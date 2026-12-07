/**
 * Zero-dependency Keccak-256 (Ethereum / Solidity standard) & ABI encoding helpers.
 */

const KECCAK_ROUNDS = 24;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const ROTC = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
  27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const PILN = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
  15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

const MASK64 = 0xffffffffffffffffn;

function rotl64(x, n) {
  const s = BigInt(n);
  return ((x << s) | (x >> (64n - s))) & MASK64;
}

function keccakF1600(state) {
  const bc = new Array(5);
  for (let round = 0; round < KECCAK_ROUNDS; round++) {
    for (let i = 0; i < 5; i++) {
      bc[i] = state[i] ^ state[i + 5] ^ state[i + 10] ^ state[i + 15] ^ state[i + 20];
    }
    for (let i = 0; i < 5; i++) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) {
        state[j + i] ^= t;
      }
    }
    let t = state[1];
    for (let i = 0; i < 24; i++) {
      const j = PILN[i];
      bc[0] = state[j];
      state[j] = rotl64(t, ROTC[i]);
      t = bc[0];
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = state[j + i];
      for (let i = 0; i < 5; i++) {
        state[j + i] ^= (~bc[(i + 1) % 5] & MASK64) & bc[(i + 2) % 5];
      }
    }
    state[0] ^= RC[round];
  }
}

/**
 * Computes Keccak-256 (pre-FIPS-202 Ethereum variant, 0x01 domain separator).
 * @param {Uint8Array|string} input Bytes or UTF-8 string (or 0x hex via hexToBytes).
 * @returns {string} 0x-prefixed 32-byte hex digest.
 */
export function keccak256(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : Uint8Array.from(input);
  const rate = 136; // 1088 bits
  const state = new Array(25).fill(0n);

  let offset = 0;
  while (offset + rate <= bytes.length) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let b = 0; b < 8; b++) {
        lane |= BigInt(bytes[offset + i * 8 + b]) << BigInt(8 * b);
      }
      state[i] ^= lane;
    }
    keccakF1600(state);
    offset += rate;
  }

  const block = new Uint8Array(rate);
  block.set(bytes.subarray(offset));
  block[bytes.length - offset] ^= 0x01;
  block[rate - 1] ^= 0x80;

  for (let i = 0; i < rate / 8; i++) {
    let lane = 0n;
    for (let b = 0; b < 8; b++) {
      lane |= BigInt(block[i * 8 + b]) << BigInt(8 * b);
    }
    state[i] ^= lane;
  }
  keccakF1600(state);

  let hex = "0x";
  for (let i = 0; i < 4; i++) {
    const lane = state[i];
    for (let b = 0; b < 8; b++) {
      const byte = Number((lane >> BigInt(8 * b)) & 0xffn);
      hex += byte.toString(16).padStart(2, "0");
    }
  }
  return hex;
}

export function hexToBytes(hex) {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: ${hex}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function functionSelector(signature) {
  return keccak256(signature).slice(0, 10);
}

export function pad32Hex(hexValue) {
  const clean = hexValue.startsWith("0x") ? hexValue.slice(2) : hexValue;
  return clean.toLowerCase().padStart(64, "0");
}

export function encodeUint256(value) {
  const n = BigInt(value);
  if (n < 0n) throw new Error("uint256 cannot be negative");
  return n.toString(16).padStart(64, "0");
}

export function encodeAddress(address) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  return address.slice(2).toLowerCase().padStart(64, "0");
}

export function addressToBytes32(address) {
  return `0x${encodeAddress(address)}`;
}

export function isValidAddress(address) {
  return typeof address === "string" && /^0x[0-9a-fA-F]{40}$/.test(address);
}

export function deterministicTxHash(seed) {
  return keccak256(`arcflow-tx:${seed}`);
}
