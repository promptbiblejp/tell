# Tell privacy audit

> Fork of BNB Smart Chain testnet (chain 97) on a local anvil node, under the real OpenFourCore implementation 0xEDF713d363b481cFB1824De1312c88D0bA541033. SealedAllocationData is the CustomData instance Core created for a token of the preset "Sealed Allocation". Test assets only, read as of the final block.

- Date: 2026-12-25T09:08:05Z (time of block 150503962)
- Scope: 0xb572c54485bef17b4baa50853b9d21750bb64ecd on chain 97, blocks 150503918–150503962, 12 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))` (largest salt seen: 256 bits)

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xa56575…9f2e | 0.05 tBNB | — | 150000000 units |
| 0x480cfa…4c28 | 0.05 tBNB | — | 80000000 units |
| 0x79ff91…605d | 0.05 tBNB | — | 300000000 units |
| 0x6f119c…d7cd | 0.05 tBNB | — | — |

## Findings

None.

## Checks passed

- Revealed salts carry up to 256 bits, too many to enumerate.
- Every bidder deposits the same amount (0.05 tBNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))).
- A bidder who did not reveal forfeited 0.05 tBNB of a 0.05 tBNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- 4 of 4 bidding addresses had sent transactions before, which links the bid to that history.
- Commit times are public (blocks 150503929–150503929). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.
- Note: 1 transaction(s) reached the launch through another contract and were not analysed.

## Verdict

- Pass
- Ready for official submit: yes, on privacy grounds; this is not a security audit
