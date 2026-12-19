# Tell privacy audit

> Simulation: fixture NakedHashLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T17:56:09Z (time of block 87)
- Scope: 0x5fbdb2315678afecb367f032d93f642f64180aa3 on chain 31337, blocks 1–87, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount))`

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x709979…79c8 | 5 test BNB | 1.5 test BNB | 1.5 test BNB |
| 0x3c44cd…93bc | 5 test BNB | 0.8 test BNB | 0.8 test BNB |
| 0x90f79b…b906 | 5 test BNB | 3 test BNB | 3 test BNB |
| 0x15d34a…6a65 | 5 test BNB | 2.25 test BNB | — |

## Findings

### [H] The commitment is a hash of guessable values
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount)). Every input other than the amount is public.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 5,000 amounts (steps of 0.001 test BNB up to 5 test BNB) and 30,969 round numbers of up to three significant digits; 35,969 hashes in 299 ms.
  - 0x709979…79c8 bid 1.5 test BNB — matches the later reveal
  - 0x3c44cd…93bc bid 0.8 test BNB — matches the later reveal
  - 0x90f79b…b906 bid 3 test BNB — matches the later reveal
  - 0x15d34a…6a65 bid 2.25 test BNB
  - 3 recovered amount(s) were later confirmed by the bidder's own reveal.

### [M] Commitments are not tied to the bidder
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: The commitment is keccak256(abi.encode(amount)). It does not include msg.sender.
- Impact: Anyone can resubmit a commitment they see in the mempool and replay the reveal once the original bidder opens it. The copier matches a bid without knowing it, which defeats sealing as a defence against copy-bidding.
- Fix: Include msg.sender in the committed hash and check it at reveal.

## Checks passed

- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.
- A bidder who did not reveal forfeited 5 test BNB of a 5 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 8–11). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail
- Ready for official submit: no
