# Tell privacy audit

> Simulation: fixture ValueTellLaunch on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-25T08:39:31Z (time of block 35)
- Scope: 0xe7f1725e7734ce288f8367e1bb143e90bb3f0512 on chain 31337, blocks 2–35, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x996550…a4dc | 1.5 test BNB | — | — |
| 0x976ea7…0aa9 | 0.8 test BNB | — | — |
| 0x14dc79…9955 | 3 test BNB | — | — |
| 0x23618e…1e8f | 2.25 test BNB | — | — |

## Findings

### [M] Deposits differ per bidder
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Bidders send different amounts with the commitment (4 distinct values among 4 bidders).
- Impact: A deposit bounds the bid from above and usually equals it. The commitment hides nothing the value field does not show.
- Fix: Take the same deposit from every bidder (the per-wallet maximum) and refund the difference at settlement.
- Evidence:
  - 0x996550…a4dc deposited 1.5 test BNB
  - 0x976ea7…0aa9 deposited 0.8 test BNB
  - 0x14dc79…9955 deposited 3 test BNB
  - 0x23618e…1e8f deposited 2.25 test BNB

## Checks passed

- Commitments resist a search of guessable amounts (1,302,642 hashes over 9 common layouts, steps of 0.001 test BNB up to 3 test BNB, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 12–15). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail unless each Medium finding is accepted in writing
- Ready for official submit: no
