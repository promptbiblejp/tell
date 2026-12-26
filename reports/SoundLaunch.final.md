# Tell privacy audit

> Simulation: fixture SoundLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-25T08:59:35Z (time of block 87)
- Scope: 0x0165878a594ca255338adfa4d48449f69242eb8f on chain 31337, blocks 7–87, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))` (largest salt seen: 255 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xdf37f8…0913 | 5 test BNB | — | 1.5 test BNB |
| 0x553bc1…7931 | 5 test BNB | — | 0.8 test BNB |
| 0x87bdce…8b5e | 5 test BNB | — | 3 test BNB |
| 0x40fc96…6624 | 5 test BNB | — | — |

## Findings

None.

## Checks passed

- Revealed salts carry up to 255 bits, too many to enumerate.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))).
- A bidder who did not reveal forfeited 5 test BNB of a 5 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 32–35). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Pass
- Ready for official submit: yes, on privacy grounds; this is not a security audit
