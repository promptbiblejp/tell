# Tell privacy audit

> Simulation: fixture SoundLaunch on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-25T08:39:31Z (time of block 35)
- Scope: 0x0165878a594ca255338adfa4d48449f69242eb8f on chain 31337, blocks 7–35, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xdf37f8…0913 | 5 test BNB | — | — |
| 0x553bc1…7931 | 5 test BNB | — | — |
| 0x87bdce…8b5e | 5 test BNB | — | — |
| 0x40fc96…6624 | 5 test BNB | — | — |

## Findings

None.

## Checks passed

- Commitments resist a search of guessable amounts (1,799,442 hashes over 9 common layouts, steps of 0.001 test BNB up to 5 test BNB, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 32–35). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Pass so far
- Ready for official submit: yes, on privacy grounds; this is not a security audit
