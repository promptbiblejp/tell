# Tell privacy audit

> Simulation: fixture CopycatLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-25T08:59:35Z (time of block 87)
- Scope: 0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9 on chain 31337, blocks 4–87, 12 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt))` (largest salt seen: 256 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0x1cbd3b…c9ec | 5 test BNB | — | 1.5 test BNB |
| 0xdf3e18…7097 | 5 test BNB | — | 0.8 test BNB |
| 0xcd3b76…ce71 | 5 test BNB | — | 3 test BNB |
| 0x2546bc…ec30 | 5 test BNB | — | 1.5 test BNB |

## Findings

### [H] A bid was copied and the copy was accepted
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: The commitment is keccak256(abi.encode(amount, salt)). It does not include msg.sender.
- Impact: Anyone can resubmit a commitment they see in the mempool and replay the reveal once the original bidder opens it. The copier matches a bid without knowing it, which defeats sealing as a defence against copy-bidding.
- Fix: Include msg.sender in the committed hash and check it at reveal.
- Evidence:
  - 0xc6fc49…6a7f was committed by 0x1cbd3b…c9ec and 0x2546bc…ec30; both revealed 1.5 test BNB

## Checks passed

- Revealed salts carry up to 256 bits, too many to enumerate.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.

## Not checkable at this block

- The cost of not revealing: no bidder has yet committed, stayed silent and settled.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 20–23). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail
- Ready for official submit: no
