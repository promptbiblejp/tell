# Tell privacy audit

> Simulation: fixture PrivateCapLaunch on a local anvil chain, test assets only, read as of the final block.

- Date: 2026-12-19T17:56:09Z (time of block 87)
- Scope: 0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0 on chain 31337, blocks 3–87, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))` (largest salt seen: 255 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xa0ee7a…9720 | 5 test BNB | — | 1.5 test BNB |
| 0xbcd404…4096 | 5 test BNB | — | 0.8 test BNB |
| 0x71be63…5788 | 5 test BNB | — | 3 test BNB |
| 0xfabb0a…694a | 5 test BNB | — | — |

## Findings

### [H] A bid-sized value travels in the clear next to the commitment
- Location: commit(bytes32,uint256) [0xe900ead8]
- Condition: Argument 2 of the commit call is an amount-like value that differs per bidder, and the contract keeps it in storage (mapping at slot 7).
- Impact: The value bounds every revealed bid from above (3 of 3) and equals it in 2. Marking a variable private does not hide it: calldata and storage are public.
- Fix: Do not take bid-dependent values at commit time. Enforce caps with the uniform deposit, or check them at reveal.
- Evidence:
  - 0xa0ee7a…9720 sent 1.5 test BNB in calldata, later revealed 1.5 test BNB
  - 0xbcd404…4096 sent 0.8 test BNB in calldata, later revealed 0.8 test BNB
  - 0x71be63…5788 sent 3.5 test BNB in calldata, later revealed 3 test BNB
  - 0xfabb0a…694a sent 2.25 test BNB in calldata
  - eth_getStorageAt(0x9fe467…a6e0, 0xb75665…94e5) returns the same value for 0xa0ee7a…9720.

## Checks passed

- Revealed salts carry up to 255 bits, too many to enumerate.
- Every bidder deposits the same amount (5 test BNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))).
- A bidder who did not reveal forfeited 5 test BNB of a 5 test BNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.
- Commit times are public (blocks 16–19). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.

## Verdict

- Fail
- Ready for official submit: no
