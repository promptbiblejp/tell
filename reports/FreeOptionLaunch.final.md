# Tell privacy audit

> Simulation: fixture FreeOptionLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T17:56:09Z (time of block 87)
- Scope: 0xdc64a140aa3e981100a9beca4e685f962f0cf6c9 on chain 31337, blocks 5–87, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))` (largest salt seen: 256 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xbda574…197e | 5 test BNB | — | 1.5 test BNB |
| 0xdd2fd4…44c0 | 5 test BNB | — | 0.8 test BNB |
| 0x8626f6…1199 | 5 test BNB | — | 3 test BNB |
| 0x09db0a…d55f | 5 test BNB | — | — |

## Findings

### [M] A bidder who never reveals loses nothing
- Location: settle() [0x11da60b4]
- Condition: A bidder who committed and did not reveal received the whole deposit back.
- Impact: Reveals are public as they land. A bidder can wait, read every other bid, and then either reveal or walk away at no cost. The last mover holds a free option on the outcome, and can pull demand to change the clearing result.
- Fix: Forfeit all or part of the deposit when a commitment is not opened, or reveal all bids in one step (threshold decryption, or a batch reveal by a committee).
- Evidence:
  - 0x09db0a…d55f committed 5 test BNB, did not reveal, and received 5 test BNB back in 0x795291…6977

## Checks passed

- Revealed salts carry up to 256 bits, too many to enumerate.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))).

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 24–27). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail unless each Medium finding is accepted in writing
- Ready for official submit: no
