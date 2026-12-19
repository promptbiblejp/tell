# Tell privacy audit

> Simulation: OpenFour Trade module SealedAllocationTradeModule on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-19T17:56:09Z (time of block 102)
- Scope: 0xa51c1fc2f0d1a1b8494ed1fe312d7c3a78ed91c0 on chain 31337, blocks 93–102, 5 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x86c53e…ac18 | 0.05 test BNB | — | — |
| 0x1aac82…d99d | 0.05 test BNB | — | — |
| 0x2f4f06…d325 | 0.05 test BNB | — | — |
| 0x1003ff…65f4 | 0.05 test BNB | — | — |

## Findings

None.

## Checks passed

- Commitments resist a search of guessable amounts (673,542 hashes over 9 common layouts, steps of 0.001 test BNB up to 0.05 test BNB, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.
- Every bidder deposits the same amount (0.05 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 99–102). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Pass so far
- Ready for official submit: yes, on privacy grounds; this is not a security audit
