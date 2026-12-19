# Tell privacy audit

> Simulation: fixture ValueTellLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T17:56:09Z (time of block 87)
- Scope: 0xe7f1725e7734ce288f8367e1bb143e90bb3f0512 on chain 31337, blocks 2–87, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))` (largest salt seen: 256 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x996550…a4dc | 1.5 test BNB | — | 1.5 test BNB |
| 0x976ea7…0aa9 | 0.8 test BNB | — | 0.8 test BNB |
| 0x14dc79…9955 | 3 test BNB | — | 3 test BNB |
| 0x23618e…1e8f | 2.25 test BNB | — | — |

## Findings

### [H] The deposit is the bid
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Bidders send different amounts with the commitment (4 distinct values among 4 bidders).
- Impact: The value field of each commit transaction states the sealed amount. All 3 revealed bids equal the deposit sent with them.
- Fix: Take the same deposit from every bidder (the per-wallet maximum) and refund the difference at settlement.
- Evidence:
  - 0x996550…a4dc deposited 1.5 test BNB, later revealed 1.5 test BNB
  - 0x976ea7…0aa9 deposited 0.8 test BNB, later revealed 0.8 test BNB
  - 0x14dc79…9955 deposited 3 test BNB, later revealed 3 test BNB
  - 0x23618e…1e8f deposited 2.25 test BNB

## Checks passed

- Revealed salts carry up to 256 bits, too many to enumerate.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))).
- A bidder who did not reveal forfeited 2.25 test BNB of a 2.25 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 12–15). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail
- Ready for official submit: no
