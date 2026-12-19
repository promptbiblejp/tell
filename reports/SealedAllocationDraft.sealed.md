# Tell privacy audit

> Simulation: OpenFour Trade module SealedAllocationDraft on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-19T17:56:09Z (time of block 102)
- Scope: 0x610178da211fef7d417bc0e6fed39f05609ad788 on chain 31337, blocks 91–102, 5 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x9dcce7…c710 | 0.05 test BNB | 150000 units | — |
| 0x1bcb8e…3cf2 | 0.05 test BNB | 80000 units | — |
| 0x8263fc…41e7 | 0.05 test BNB | 300000 units | — |
| 0xcf2d5b…1f91 | 0.05 test BNB | 225000 units | — |

## Findings

### [H] The commitment is a hash of guessable values
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount, msg.sender)). Every input other than the amount is public.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 50 amounts (steps of 0.001 test BNB up to 0.05 test BNB) and 30,969 round numbers of up to three significant digits; 155,095 hashes in 1462 ms.
  - 0x9dcce7…c710 bid 150000 units
  - 0x1bcb8e…3cf2 bid 80000 units
  - 0x8263fc…41e7 bid 300000 units
  - 0xcf2d5b…1f91 bid 225000 units

## Checks passed

- Every bidder deposits the same amount (0.05 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 95–98). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail
- Ready for official submit: no
