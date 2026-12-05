/**
 * wallet.ts — validate a receiving address BEFORE money is pointed at it.
 *
 * WHY
 *
 * Two mistakes cost money, and both are silent:
 *
 *   1. the wrong network — an ERC-20 USDC sent to a Solana address is gone
 *   2. a typo — a 44-character base58 string or a 42-character hex string
 *      is well-formed even when one character is wrong
 *
 * Neither produces an error at the moment of the mistake. The transfer
 * succeeds and the money disappears. So every payout address is checked
 * first, with the strongest available test for each chain:
 *
 *   Solana  · base58 decodes to 32 bytes · the point is on the ed25519
 *            curve · the USDC associated-token account is derived · an
 *            account has existed at that address
 *   EVM     · the EIP-55 checksum matches (the case of every letter encodes
 *            a hash of the address itself — a wrong character breaks it)
 *
 * The EIP-55 check is the one that earns its keep on EVM chains: roughly
 * half of all single-character typos still produce a valid 20-byte address,
 * but almost none of them survive the checksum.
 *
 * READ-ONLY. It only calls public RPC and public APIs. It never signs.
 */

import { decodeBase58, encodeBase58 } from './base58.js';
import { findProgramAddress, isOnEd25519Curve } from './tokenmeta.js';
import { checkEvmAddress } from './keccak.js';
import { RpcPool } from './rpc.js';
import { fetchJson } from './util.js';

export const USDC_MINT_SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

/**
 * USDC on Base.
 *
 * NOTE: this is NOT `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` — that is
 * USDC on **Ethereum mainnet**, and using it here is precisely the
 * wrong-network mistake this module exists to prevent. The first version of
 * this file had it wrong, and the symptom was subtle: every `eth_call`
 * against the wrong address returned an empty `0x` result instead of an
 * error, which looks like "balance zero" rather than "wrong contract".
 *
 * The Base USDC (USDbC) contract is `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`.
 * `verifyUsdcContract()` below asserts the address really is a contract on
 * Base, so the same mistake cannot pass silently again.
 */
export const USDC_CONTRACT_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

/** Public Base RPC endpoints. All are free and keyless. */
export const BASE_RPC_ENDPOINTS = [
  'https://1rpc.io/base',
  'https://base-mainnet.public.blastapi.io',
  'https://base.gateway.tenderly.co',
  'https://mainnet.base.org',
];

export type WalletNetwork = 'solana' | 'base';

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'info';

export interface WalletCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface WalletBalance {
  label: string;
  value: string;
}

export interface WalletReport {
  address: string;
  network: WalletNetwork;
  checks: WalletCheck[];
  balances: WalletBalance[];
  /** True when the address can receive the asset it was asked about. */
  ready: boolean;
  /** One-line verdict. */
  summary: string;
  /** The derived USDC associated-token account (Solana only). */
  usdcAta?: string;
  /** The EIP-55 checksummed spelling (EVM only). */
  checksummed?: string;
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RE = /^0x[0-9a-fA-F]{40}$/;

/** Guess the network from the shape of the address. */
export function detectNetwork(address: string): WalletNetwork | null {
  if (EVM_RE.test(address)) return 'base';
  if (BASE58_RE.test(address)) return 'solana';
  return null;
}

/** The USDC associated-token account for an owner, derived on chain. */
export function deriveUsdcAta(owner: string): string {
  const { address } = findProgramAddress(
    [Buffer.from(decodeBase58(owner)), Buffer.from(decodeBase58(USDC_MINT_SOLANA))],
    Buffer.from(decodeBase58(ASSOCIATED_TOKEN_PROGRAM)),
  );
  return encodeBase58(address);
}

// ── Solana ───────────────────────────────────────────────────────────────────

async function inspectSolana(address: string): Promise<WalletReport> {
  const checks: WalletCheck[] = [];
  const balances: WalletBalance[] = [];

  // 1. shape
  if (!BASE58_RE.test(address)) {
    checks.push({
      name: 'format',
      status: 'fail',
      detail: 'not a base58 string of the right length',
    });
    return {
      address,
      network: 'solana',
      checks,
      balances,
      ready: false,
      summary: 'not a Solana address',
    };
  }
  checks.push({ name: 'format', status: 'ok', detail: 'base58, 32–44 characters' });

  // 2. decode
  let bytes: Uint8Array;
  try {
    bytes = decodeBase58(address);
  } catch (e) {
    checks.push({
      name: 'decode',
      status: 'fail',
      detail: `base58 decode failed: ${(e as Error).message}`,
    });
    return {
      address,
      network: 'solana',
      checks,
      balances,
      ready: false,
      summary: 'not decodable',
    };
  }
  if (bytes.length !== 32) {
    checks.push({
      name: 'decode',
      status: 'fail',
      detail: `${bytes.length} bytes decoded, expected 32`,
    });
    return {
      address,
      network: 'solana',
      checks,
      balances,
      ready: false,
      summary: 'wrong key length',
    };
  }
  checks.push({ name: 'decode', status: 'ok', detail: '32 bytes — a valid ed25519 public key' });

  // 3. curve
  const onCurve = isOnEd25519Curve(bytes);
  checks.push({
    name: 'ed25519 curve',
    status: onCurve ? 'ok' : 'warn',
    detail: onCurve
      ? 'the point is on the curve'
      : 'off-curve — still a legal account, but a typo usually lands here',
  });

  // 4. the account that would actually be credited
  let ata = '';
  try {
    ata = deriveUsdcAta(address);
    checks.push({
      name: 'USDC ATA',
      status: 'ok',
      detail: `${ata} (derived — this is the account that would be credited)`,
    });
  } catch (e) {
    checks.push({
      name: 'USDC ATA',
      status: 'fail',
      detail: `could not derive: ${(e as Error).message}`,
    });
  }

  // 5–7. live chain state
  const rpc = new RpcPool({ verbose: false });
  try {
    const info = await rpc.tryCall<{ value: { lamports: number } | null }>('getAccountInfo', [
      address,
      { encoding: 'base64' },
    ]);
    if (info?.value) {
      checks.push({
        name: 'account',
        status: 'ok',
        detail: 'exists on chain — this address has been used',
      });
    } else {
      checks.push({
        name: 'account',
        status: 'warn',
        detail:
          'no account has ever existed here — exactly what a typo looks like, and also what a brand-new wallet looks like',
      });
    }
  } catch (e) {
    checks.push({ name: 'account', status: 'warn', detail: `could not read: ${(e as Error).message}` });
  }

  try {
    // getBalance answers `{ context, value }` — the lamports are in `value`.
    // Reading the object itself as a number is how the first version of this
    // file printed "SOL NaN".
    const res = await rpc.tryCall<{ value: number } | null>('getBalance', [address]);
    const lamports = res?.value;
    if (typeof lamports === 'number') {
      balances.push({ label: 'SOL', value: `${(lamports / 1e9).toFixed(9)}` });
    }
  } catch {
    /* a read-only report must never break on a rate limit */
  }

  try {
    const accounts = await rpc.tryCall<{
      value: Array<{ pubkey: string; account: { data: { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } } } }>;
    }>('getTokenAccountsByOwner', [address, { mint: USDC_MINT_SOLANA }, { encoding: 'jsonParsed' }]);
    const list = accounts?.value ?? [];
    if (list.length === 0) {
      balances.push({ label: 'USDC', value: '0 (no token account yet — it is created on first deposit)' });
    } else {
      let total = 0;
      for (const a of list) {
        const info = a.account.data.parsed.info;
        total += Number(info.tokenAmount.amount) / 10 ** info.tokenAmount.decimals;
      }
      balances.push({ label: 'USDC', value: total.toLocaleString('en-US', { maximumFractionDigits: 6 }) });
    }
  } catch {
    /* ignore */
  }

  const ready = ata !== '';
  return {
    address,
    network: 'solana',
    checks,
    balances,
    ready,
    usdcAta: ata || undefined,
    summary: ready
      ? 'ready to receive USDC on Solana — the sender pays the ATA rent, so receiving costs nothing'
      : 'not ready — the associated-token account could not be derived',
  };
}

// ── Base (EVM) ──────────────────────────────────────────────────────────────

async function baseRpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastErr: unknown;
  for (const endpoint of BASE_RPC_ENDPOINTS) {
    try {
      return await fetchJson<T>(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        retries: 1,
        timeoutMs: 15_000,
      });
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Assert that the USDC contract really is a contract on Base.
 *
 * This exists because of a bug this module shipped with: the constant
 * pointed at Ethereum mainnet's USDC. `eth_call` against an address with no
 * code returns an EMPTY `0x` result rather than an error — which reads
 * exactly like "the balance is zero". Silent zeros are worse than a crash,
 * so the contract is now checked explicitly before its balance is trusted.
 */
export async function verifyUsdcContract(): Promise<{
  ok: boolean;
  detail: string;
}> {
  try {
    const res = await baseRpc<{ result: string }>('eth_getCode', [USDC_CONTRACT_BASE, 'latest']);
    const code = res.result ?? '0x';
    if (code && code.length > 2) {
      return { ok: true, detail: `USDC is a contract on Base (${code.length} bytes of code)` };
    }
    return {
      ok: false,
      detail:
        'the Base USDC address has no code on this endpoint — wrong contract address, or a limited free RPC',
    };
  } catch (e) {
    return { ok: false, detail: `could not verify: ${(e as Error).message}` };
  }
}

async function inspectBase(address: string): Promise<WalletReport> {
  const checks: WalletCheck[] = [];
  const balances: WalletBalance[] = [];

  // 1. format + checksum
  const evm = checkEvmAddress(address);
  if (evm.checksum === 'malformed') {
    checks.push({ name: 'format', status: 'fail', detail: evm.detail });
    return {
      address,
      network: 'base',
      checks,
      balances,
      ready: false,
      summary: 'not an EVM address',
    };
  }
  checks.push({
    name: 'format',
    status: 'ok',
    detail: '0x + 40 hex characters',
  });

  if (evm.checksum === 'ok') {
    checks.push({
      name: 'EIP-55 checksum',
      status: 'ok',
      detail: 'matches — the address was copied correctly',
    });
  } else if (evm.checksum === 'not-mixed-case') {
    checks.push({
      name: 'EIP-55 checksum',
      status: 'warn',
      detail:
        'the address is written in a single case, so the checksum carries no information — copy it again from the wallet app and it should come back mixed-case',
    });
  } else {
    checks.push({
      name: 'EIP-55 checksum',
      status: 'fail',
      detail: `does NOT match — at least one character is wrong. The correct spelling would be ${evm.expected}`,
    });
  }

  // 2. native balance
  try {
    const res = await baseRpc<{ result: string }>('eth_getBalance', [address, 'latest']);
    const wei = BigInt(res.result);
    balances.push({ label: 'ETH', value: `${(Number(wei) / 1e18).toFixed(9)}` });
  } catch (e) {
    checks.push({
      name: 'balance',
      status: 'warn',
      detail: `could not read: ${(e as Error).message}`,
    });
  }

  // 3. has the account ever done anything?
  try {
    const res = await baseRpc<{ result: string }>('eth_getTransactionCount', [address, 'latest']);
    const nonce = Number(BigInt(res.result));
    checks.push({
      name: 'account',
      status: nonce > 0 ? 'ok' : 'warn',
      detail:
        nonce > 0
          ? `exists on chain — ${nonce} transaction(s) sent from this address`
          : 'no transactions yet — that is normal for a brand-new wallet, but a typo looks identical',
    });
  } catch (e) {
    checks.push({
      name: 'account',
      status: 'warn',
      detail: `could not read: ${(e as Error).message}`,
    });
  }

  // 4. USDC balance — eth_call to balanceOf(address)
  const contract = await verifyUsdcContract();
  checks.push({
    name: 'USDC contract',
    status: contract.ok ? 'ok' : 'warn',
    detail: contract.detail,
  });

  try {
    const data = `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}`;
    const res = await baseRpc<{ result: string }>('eth_call', [
      { to: USDC_CONTRACT_BASE, data },
      'latest',
    ]);
    const raw = res.result ?? '0x0';
    if (!raw || raw === '0x') {
      balances.push({ label: 'USDC', value: 'unavailable — the RPC returned an empty result' });
    } else {
      balances.push({
        label: 'USDC',
        value: `${(Number(BigInt(raw)) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })}`,
      });
    }
  } catch (e) {
    balances.push({ label: 'USDC', value: `unavailable — ${(e as Error).message}` });
  }

  const ready = evm.checksum !== 'mismatch';
  return {
    address,
    network: 'base',
    checks,
    balances,
    ready,
    checksummed: evm.expected || undefined,
    summary: ready
      ? 'ready to receive USDC on Base — the sender pays the gas, and the address needs no setup'
      : 'NOT ready — the EIP-55 checksum failed, so this address was copied incorrectly',
  };
}

// ── entry point ─────────────────────────────────────────────────────────────

export async function inspectWallet(
  address: string,
  network: WalletNetwork | 'auto' = 'auto',
): Promise<WalletReport> {
  const net = network === 'auto' ? detectNetwork(address) : network;
  if (net === 'solana') return inspectSolana(address);
  if (net === 'base') return inspectBase(address);
  return {
    address,
    network: 'solana',
    checks: [
      {
        name: 'format',
        status: 'fail',
        detail: 'not a recognisable Solana (base58) or EVM (0x…) address',
      },
    ],
    balances: [],
    ready: false,
    summary: 'not a valid address',
  };
}
