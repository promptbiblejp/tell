# Tell privacy audit

> Fork of BNB Smart Chain testnet (chain 97) on a local anvil node, under the real OpenFourCore implementation 0xEDF713d363b481cFB1824De1312c88D0bA541033. SealedAllocationDraft is the CustomData instance Core created for a token of the preset "Sealed Allocation (draft)". Test assets only, read as of the final block.

- Date: 2026-12-25T09:08:05Z (time of block 150503962)
- Scope: 0xb4a03af385df9aba075770aaa3500eceb6c09d87 on chain 97, blocks 150503919–150503962, 11 call(s)
- Phase at this block: revealing or settled
- Method: public data only (logs, transactions, receipts, storage, balances). No ABI, source or key was used.
- Commitment, as learned from the reveals: `keccak256(abi.encode(amount, msg.sender))`

## What an observer holds

| Bidder | Deposit | Recovered while sealed | Revealed by the bidder |
| --- | --- | --- | --- |
| 0xa56575…9f2e | 0.05 tBNB | 150000000 units | 150000000 units |
| 0x480cfa…4c28 | 0.05 tBNB | 80000000 units | 80000000 units |
| 0x79ff91…605d | 0.05 tBNB | 300000000 units | 300000000 units |
| 0x6f119c…d7cd | 0.05 tBNB | 225000000 units | — |

## Findings

### [H] The commitment is a hash of guessable values
- Location: commit(bytes32) [0xf14fcbc8]
- Condition: Each commitment equals keccak256(abi.encode(amount, msg.sender)). Every input other than the amount is public. The reveal call takes 1 more argument(s) that the hash ignores.
- Impact: An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. 4 of 4 bids were recovered from public data alone.
- Fix: Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).
- Evidence:
  - Search space: 50 amounts (steps of 0.001 tBNB up to 0.05 tBNB) and 30,969 round numbers of up to three significant digits; 124,076 hashes in 960 ms.
  - 0xa56575…9f2e bid 150000000 units — matches the later reveal
  - 0x480cfa…4c28 bid 80000000 units — matches the later reveal
  - 0x79ff91…605d bid 300000000 units — matches the later reveal
  - 0x6f119c…d7cd bid 225000000 units
  - 3 recovered amount(s) were later confirmed by the bidder's own reveal.

## Checks passed

- Every bidder deposits the same amount (0.05 tBNB); the deposit says nothing about the bid.
- The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (keccak256(abi.encode(amount, msg.sender))).
- A bidder who did not reveal forfeited 0.05 tBNB of a 0.05 tBNB deposit, so withholding has a cost.

## Residual risk

- Participation is public: 4 addresses committed, and the count is visible while bidding is open.
- 4 of 4 bidding addresses had sent transactions before, which links the bid to that history.
- Commit times are public (blocks 150503930–150503930). Timing can single out a bidder who is known to act at a given moment.
- After the reveal phase every amount is public and tied to its address. This design seals bids only until then.
- Note: 1 transaction(s) reached the launch through another contract and were not analysed.

## Verdict

- Fail
- Ready for official submit: no
