# Tell privacy audit

> Simulation: fixture CopycatLaunch on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-25T08:39:31Z (time of block 35)
- Scope: 0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9 on chain 31337, blocks 4–35, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x1cbd3b…c9ec | 5 test BNB | — | — |
| 0xdf3e18…7097 | 5 test BNB | — | — |
| 0xcd3b76…ce71 | 5 test BNB | — | — |
| 0x2546bc…ec30 | 5 test BNB | — | — |

## Findings

### [M] The same commitment was submitted by more than one address
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Two addresses submitted byte-identical commitments. A commitment that includes the sender cannot repeat.
- Impact: Anyone can resubmit a commitment they see in the mempool and replay the reveal once the original bidder opens it. The copier matches a bid without knowing it, which defeats sealing as a defence against copy-bidding.
- Fix: Include msg.sender in the committed hash and check it at reveal.
- Evidence:
  - 0xc6fc49…6a7f was committed by 0x1cbd3b…c9ec and 0x2546bc…ec30

## Checks passed

- Commitments resist a search of guessable amounts (1,799,442 hashes over 9 common layouts, steps of 0.001 test BNB up to 5 test BNB, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 20–23). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail unless each Medium finding is accepted in writing
- Ready for official submit: no
