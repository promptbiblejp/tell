# Tell privacy audit

> Simulation: OpenFour Trade module SealedAllocationDraft on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T18:16:11Z (time of block 118)
- Scope: 0x610178da211fef7d417bc0e6fed39f05609ad788 on chain 31337, blocks 91–118, 12 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, msg.sender))`

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x9dcce7…c710 | 0.05 test BNB | 150000 units | 150000 units |
| 0x1bcb8e…3cf2 | 0.05 test BNB | 80000 units | 80000 units |
| 0x8263fc…41e7 | 0.05 test BNB | 300000 units | 300000 units |
| 0xcf2d5b…1f91 | 0.05 test BNB | 225000 units | — |

## Findings

### [H] The commitment is a hash of guessable values
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount, msg.sender)). Every input other than the amount is public. The reveal call takes 1 more argument(s) that the hash ignores.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 50 amounts (steps of 0.001 test BNB up to 0.05 test BNB) and 30,969 round numbers of up to three significant digits; 124,076 hashes in 1061 ms.
  - 0x9dcce7…c710 bid 150000 units — matches the later reveal
  - 0x1bcb8e…3cf2 bid 80000 units — matches the later reveal
  - 0x8263fc…41e7 bid 300000 units — matches the later reveal
  - 0xcf2d5b…1f91 bid 225000 units
  - 3 recovered amount(s) were later confirmed by the bidder's own reveal.

## Checks passed

- Every bidder deposits the same amount (0.05 test BNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, msg.sender))).
- A bidder who did not reveal forfeited 0.05 test BNB of a 0.05 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 95–98). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail
- Ready for official submit: no
