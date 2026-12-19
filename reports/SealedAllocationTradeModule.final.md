# Tell privacy audit

> Simulation: OpenFour Trade module SealedAllocationTradeModule on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T18:16:11Z (time of block 118)
- Scope: 0xa51c1fc2f0d1a1b8494ed1fe312d7c3a78ed91c0 on chain 31337, blocks 93–118, 12 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))` (largest salt seen: 256 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x86c53e…ac18 | 0.05 test BNB | — | 150000 units |
| 0x1aac82…d99d | 0.05 test BNB | — | 80000 units |
| 0x2f4f06…d325 | 0.05 test BNB | — | 300000 units |
| 0x1003ff…65f4 | 0.05 test BNB | — | — |

## Findings

None.

## Checks passed

- Revealed salts carry up to 256 bits, too many to enumerate.
- Every bidder deposits the same amount (0.05 test BNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))).
- A bidder who did not reveal forfeited 0.05 test BNB of a 0.05 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 99–102). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Pass
- Ready for official submit: yes, on privacy grounds; this is not a security audit
