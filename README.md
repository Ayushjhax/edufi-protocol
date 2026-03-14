# EduFi Protocol

Solana program (Anchor) for tranched student loan funding. Manages a treasury vault, senior/junior investments, staking, disbursements to originators, repayment recording, yield distribution, and redemptions.

## Overview

- **Treasury vault** — Holds pooled USDC; initialized per bundle/pool.
- **Invest** — Investors deposit USDC and receive EDUFI tokens (1:1) for a given tranche (Senior or Junior).
- **Stake** — Stake EDUFI tokens to earn yield.
- **Disburse** — Revenue manager sends funds from vault to credit originators.
- **Record repayment** — Log principal + interest from borrowers.
- **Distribute yield** — Distribute accrued yield to stakers.
- **Redeem** — Redeem EDUFI for USDC (subject to pool rules).

## Prerequisites

- [Rust](https://rustup.rs/) (stable)
- [Solana CLI](https://docs.solana.com/cli/install-solana-cli-tools)
- [Anchor CLI](https://www.anchor-lang.com/docs/installation) 0.32.x

```bash
# Check versions
rustc --version
solana --version
anchor --version
```

## Build & Test

```bash
cd edufi-protocol
anchor build
anchor test
```

For local validator + tests:

```bash
solana-test-validator   # in one terminal
anchor test             # in another
```

## Program ID

- **Program ID:** `9E8vaNxjSSRGhpnv9PwjVfBdFjS2QuF5PwiDz6SVAk9N` (configured in `Anchor.toml` and `lib.rs`).
- For a new keypair and deploy, generate and set the program id:

```bash
solana address -k target/deploy/edufi-keypair.json
# Update declare_id! in programs/edufi/src/lib.rs and [programs.localnet] in Anchor.toml
anchor build
```

## Project Structure

```
edufi-protocol/
├── Anchor.toml                 # Anchor config (program id, cluster, scripts)
├── Cargo.toml                  # Workspace (programs/edufi)
└── programs/
    └── edufi/
        ├── Cargo.toml
        └── src/
            ├── lib.rs              # Program entry, instructions, events
            ├── errors.rs            # Custom errors
            ├── state/
            │   ├── mod.rs           # TrancheType enum
            │   ├── treasury_vault.rs
            │   ├── stake_record.rs
            │   └── repayment_record.rs
            └── instructions/
                ├── mod.rs
                ├── initialize_vault.rs
                ├── invest.rs
                ├── stake_tokens.rs
                ├── disburse.rs
                ├── record_repayment.rs
                ├── distribute_yield.rs
                └── redeem.rs
```

## Instructions

| Instruction | Description |
|-------------|-------------|
| `initialize_vault` | Create treasury vault for a pool (authority, token mint, etc.). |
| `invest` | Deposit USDC; receive EDUFI tokens for the given tranche (Senior/Junior). |
| `stake_tokens` | Stake EDUFI tokens to participate in yield. |
| `disburse_to_originator` | Transfer USDC from vault to a credit originator (revenue manager). |
| `record_repayment` | Record principal + interest repayment from borrowers. |
| `distribute_yield` | Distribute accrued yield to stakers. |
| `redeem` | Redeem EDUFI for USDC (e.g. at maturity or per pool rules). |

## Events

- `InvestmentEvent` — investor, amount, tranche.
- `DisbursementEvent` — originator, amount, timestamp.
- `YieldDistributedEvent` — total principal and interest distributed.

## Configuration

- **Cluster:** `localnet` by default in `Anchor.toml`. Change `[provider]` and `[programs.localnet]` for devnet/mainnet.
- **Wallet:** `~/.config/solana/id.json` (override with `anchor deploy --provider.wallet <path>`).

## Integration

The **frontend** in the sibling `frontend/` folder is a demo UI that uses mock data and mock transactions. To integrate with this program you would:

1. Deploy the program (e.g. `anchor deploy --provider.cluster devnet`).
2. Replace mock RPC and tx helpers in `frontend/lib/solana/` with real `@solana/web3.js` and Anchor client calls using the same program ID and account layouts.
