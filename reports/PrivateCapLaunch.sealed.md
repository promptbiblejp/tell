# Tell privacy audit

> Simulation: fixture PrivateCapLaunch on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-19T17:36:05Z (time of block 35)
- Scope: 0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0 on chain 31337, blocks 3–35, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xa0ee7a…9720 | 5 test BNB | — | — |
| 0xbcd404…4096 | 5 test BNB | — | — |
| 0x71be63…5788 | 5 test BNB | — | — |
| 0xfabb0a…694a | 5 test BNB | — | — |

## Findings

### [M] A bid-sized value travels in the clear next to the commitment
- Location: commit(bytes32,uint256) [0xe900ead8]
- Condition: Argument 2 of the commit call is an amount-like value that differs per bidder, and the contract keeps it in storage (mapping at slot 7).
- Impact: An observer reads a per-bidder amount before the reveal phase. If it is a cap or the bid itself, the commitment hides nothing more.
- Fix: Do not take bid-dependent values at commit time. Enforce caps with the uniform deposit, or check them at reveal.
- Evidence:
  - 0xa0ee7a…9720 sent 1.5 test BNB in calldata
  - 0xbcd404…4096 sent 0.8 test BNB in calldata
  - 0x71be63…5788 sent 3.5 test BNB in calldata
  - 0xfabb0a…694a sent 2.25 test BNB in calldata
  - eth_getStorageAt(0x9fe467…a6e0, 0xb75665…94e5) returns the same value for 0xa0ee7a…9720.

## Checks passed

- Commitments resist a search of guessable amounts (1,799,442 hashes over 9 common layouts, steps of 0.001 test BNB up to 5 test BNB, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 16–19). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail unless each Medium finding is accepted in writing
- Ready for official submit: no
