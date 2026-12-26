# Tell privacy audit

> Fork of BNB Smart Chain testnet (chain 97) on a local anvil node, under the real OpenFourCore implementation 0xEDF713d363b481cFB1824De1312c88D0bA541033. SealedAllocationDraft is the CustomData instance Core created for a token of the preset "Sealed Allocation (draft)". Test assets only, read as of the last sealed block.

- Date: 2026-12-25T08:38:04Z (time of block 150503930)
- Scope: 0xb4a03af385df9aba075770aaa3500eceb6c09d87 on chain 97, blocks 150503919–150503930, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xa56575…9f2e | 0.05 tBNB | 150000000 units | — |
| 0x480cfa…4c28 | 0.05 tBNB | 80000000 units | — |
| 0x79ff91…605d | 0.05 tBNB | 300000000 units | — |
| 0x6f119c…d7cd | 0.05 tBNB | 225000000 units | — |

## Findings

### [H] The commitment is a hash of guessable values
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount, msg.sender)). Every input other than the amount is public.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 50 amounts (steps of 0.001 tBNB up to 0.05 tBNB) and 30,969 round numbers of up to three significant digits; 155,095 hashes in 1389 ms.
  - 0xa56575…9f2e bid 150000000 units
  - 0x480cfa…4c28 bid 80000000 units
  - 0x79ff91…605d bid 300000000 units
  - 0x6f119c…d7cd bid 225000000 units

## Checks passed

- Every bidder deposits the same amount (0.05 tBNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- 4 of 4 bidding addresses had sent transactions before, which links the bid to that history.
- Commit times are public (blocks 150503930–150503930). Timing can single out a bidder who is known to act at a given moment.
- Note: 1 transaction(s) reached the launch through another contract and were not analysed.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail
- Ready for official submit: no
