# Tell privacy audit

> Simulation: fixture NakedHashLaunch on a local anvil chain, test assets only, read as of the last sealed block.

- Date: 2026-12-19T17:36:05Z (time of block 35)
- Scope: 0x5fbdb2315678afecb367f032d93f642f64180aa3 on chain 31337, blocks 1–35, 4 call(s)
- Phase at this block: sealed
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x709979…79c8 | 5 test BNB | 1.5 test BNB | — |
| 0x3c44cd…93bc | 5 test BNB | 0.8 test BNB | — |
| 0x90f79b…b906 | 5 test BNB | 3 test BNB | — |
| 0x15d34a…6a65 | 5 test BNB | 2.25 test BNB | — |

## Findings

### [H] The commitment is a hash of guessable values
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount)). Every input other than the amount is public.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 5,000 amounts (steps of 0.001 test BNB up to 5 test BNB) and 30,969 round numbers of up to three significant digits; 35,969 hashes in 339 ms.
  - 0x709979…79c8 bid 1.5 test BNB
  - 0x3c44cd…93bc bid 0.8 test BNB
  - 0x90f79b…b906 bid 3 test BNB
  - 0x15d34a…6a65 bid 2.25 test BNB

## Checks passed

- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.
- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 8–11). Timing can single out a bidder who is known to act at a given moment.
- Note: No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.

## Verdict

- Fail
- Ready for official submit: no
