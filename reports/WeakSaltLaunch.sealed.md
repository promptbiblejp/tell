# Tell privacy audit

> Simulation: fixture WeakSaltLaunch on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-25T08:39:31Z (time of block 35)
- Scope: 0x5fc8d32690cc91d4c39d9d3abcbd16989f875707 on chain 31337, blocks 6–35, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x02484c…627d | 5 test BNB | 1.5 test BNB | — |
| 0x08135d…1bbe | 5 test BNB | 0.8 test BNB | — |
| 0x5e661b…43f1 | 5 test BNB | 3 test BNB | — |
| 0x61097b…c295 | 5 test BNB | 2.25 test BNB | — |

## Findings

### [H] The salt is too short to hide the amount
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount, salt, msg.sender)), where the salt takes at most 256 values. Every input other than the amount is public or small enough to enumerate.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 500 amounts (steps of 0.01 test BNB up to 5 test BNB) × 256 salts; 1,287,442 hashes in 10871 ms.
  - 0x02484c…627d bid 1.5 test BNB (salt 7)
  - 0x08135d…1bbe bid 0.8 test BNB (salt 0)
  - 0x5e661b…43f1 bid 3 test BNB (salt 201)
  - 0x61097b…c295 bid 2.25 test BNB (salt 33)

## Checks passed

- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 28–31). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail
- Ready for official submit: no
