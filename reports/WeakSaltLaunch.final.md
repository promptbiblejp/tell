# Tell privacy audit

> Simulation: fixture WeakSaltLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T17:56:09Z (time of block 87)
- Scope: 0x5fc8d32690cc91d4c39d9d3abcbd16989f875707 on chain 31337, blocks 6–87, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender))` (largest salt seen: 8 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x02484c…627d | 5 test BNB | 1.5 test BNB | 1.5 test BNB |
| 0x08135d…1bbe | 5 test BNB | 0.8 test BNB | 0.8 test BNB |
| 0x5e661b…43f1 | 5 test BNB | 3 test BNB | 3 test BNB |
| 0x61097b…c295 | 5 test BNB | 2.25 test BNB | — |

## Findings

### [H] The salt is too short to hide the amount
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount, salt, msg.sender)), where the salt takes at most 256 values. Every input other than the amount is public or small enough to enumerate.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 500 amounts (steps of 0.01 test BNB up to 5 test BNB) × 256 salts; 512,000 hashes in 4038 ms.
  - 0x02484c…627d bid 1.5 test BNB (salt 7) — matches the later reveal
  - 0x08135d…1bbe bid 0.8 test BNB (salt 0) — matches the later reveal
  - 0x5e661b…43f1 bid 3 test BNB (salt 201) — matches the later reveal
  - 0x61097b…c295 bid 2.25 test BNB (salt 33)
  - 3 recovered amount(s) were later confirmed by the bidder's own reveal.

## Checks passed

- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender))).
- A bidder who did not reveal forfeited 5 test BNB of a 5 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 28–31). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail
- Ready for official submit: no
