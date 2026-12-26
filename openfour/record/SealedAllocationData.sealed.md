# Tell privacy audit

> Fork of BNB Smart Chain testnet (chain 97) on a local anvil node, under the real OpenFourCore implementation 0xEDF713d363b481cFB1824De1312c88D0bA541033. SealedAllocationData is the CustomData instance Core created for a token of the preset "Sealed Allocation". Test assets only, read as of the last sealed block.

- Date: 2026-12-25T08:38:04Z (time of block 150503930)
- Scope: 0xb572c54485bef17b4baa50853b9d21750bb64ecd on chain 97, blocks 150503918–150503930, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xa56575…9f2e | 0.05 tBNB | — | — |
| 0x480cfa…4c28 | 0.05 tBNB | — | — |
| 0x79ff91…605d | 0.05 tBNB | — | — |
| 0x6f119c…d7cd | 0.05 tBNB | — | — |

## Findings

None.

## Checks passed

- Commitments resist a search of guessable amounts (673,542 hashes over 9 common layouts, steps of 0.001 tBNB up to 0.05 tBNB, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.
- Every bidder deposits the same amount (0.05 tBNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- 4 of 4 bidding addresses had sent transactions before, which links the bid to that history.
- Commit times are public (blocks 150503929–150503929). Timing can single out a bidder who is known to act at a given moment.
- Note: 1 transaction(s) reached the launch through another contract and were not analysed.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Pass so far
- Ready for official submit: yes, on privacy grounds; this is not a security audit
