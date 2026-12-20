# Tell

**What a sealed bid still tells.**

A sealed-bid launch promises that nobody sees your bid until everyone has bid. Tell takes the
address of such a launch, reads only what is public, and reports what an observer already knows:
often the bids themselves.

It needs no ABI, no source code and no key. It never sends a transaction. The report comes out in
the format OpenFour asks module developers to attach to a submission.

It ships with `SealedAllocationTradeModule`, a sealed-allocation Trade module written to
OpenFour's module rules, together with the flawed first draft that Tell caught.

Built for the BNB Privacy Hackathon, Four.meme track (*Private Moves, Public Memes*).

- Demo video (2:19): https://youtu.be/yediyk4mFEE
- Live page, runs in the browser: https://promptbiblejp.github.io/tell/

## The problem

Sealed-bid and commit-reveal launches are the most common way builders try to stop sniping and
copy-bidding. Whether one works depends on details that are easy to get wrong and invisible in a
demo: what goes into the hash, how the deposit is taken, what a silent bidder loses.

OpenFour reviews a mechanism before it is listed. Its published audit checklist
(`developer/skills/openfour-developer/audit.md` in `four-meme-community/openfour-docs`) covers
initialisation, custody, fees and migration. It has no item about what a mechanism reveals. A
launch can pass every line of it and still publish every bid.

Tell is that missing step. Its users are the builder of a privacy launch mechanism, before
submitting it, and the reviewer who has to decide whether "sealed" is true.

## What it checks

| Check | What Tell does | Finding |
| --- | --- | --- |
| Reversible commitment | Hashes candidate amounts under common layouts, and under the real layout once any reveal has shown it, and looks for the commitments on chain | High: bids recovered while sealed |
| Deposit | Compares the value sent with each commitment | Medium if deposits differ; High once reveals prove the deposit is the bid |
| Plaintext beside the commitment | Looks for a bid-sized argument in the commit call, and for the same value in the contract's storage | Medium; High once reveals prove it bounds the bid |
| Binding to the bidder | Learns the hash layout from the reveals and checks whether `msg.sender` is in it; looks for the same commitment from two addresses | Medium; High when a copied bid was accepted |
| Cost of silence | Finds bidders who committed, never revealed and settled, and measures what they got back | Medium when the whole deposit returns |
| Salt size | Measures the largest salt revealed | High if it can be enumerated; Medium under 80 bits |

Every report also lists what a commit-reveal launch shows however well it is built (who bid, how
many, when, and whether the address has a history), and which checks could not be made at the
block it was read at.

Tell reads the chain *as of a block*. Read at the last block of the commit phase, the report is
what an observer holds while bids are supposed to be sealed.

## Try it

The web page runs the auditor in your browser on nine recorded launches. Open `web/index.html`
(it works from a local file) or the hosted copy at
<https://promptbiblejp.github.io/tell/>.

From the command line, against any RPC endpoint:

```
node cli.mjs 0xYourLaunch --rpc https://your-rpc [--at <block>]
```

The exit code is 0 for a pass and 1 otherwise, so it can gate a submission in CI.

To reproduce everything from scratch you need Node.js (written on version 24) and Foundry (`forge`, `anvil`):

```
npm run build     # compile the fixtures
npm test          # play the launches on a local chain and audit them (about 2 minutes)
npm run record    # re-record the launches and write reports/
npm run web       # rebuild web/tell.js and web/recordings.js
```

There are no npm dependencies.

## The OpenFour module

`contracts/openfour/SealedAllocationTradeModule.sol` is a Trade module for OpenFour
(`module.trade.sealed_allocation`). Before trading opens, each bidder commits to the token
amount they want and posts the same bond as everyone else. After the commit window they
reveal. If demand exceeds the amount on offer, everyone is scaled down by the same factor.
`evaluate` then lets each bidder buy up to their allocation through OpenFourCore, at the price
the preset's Curve module sets. Snipers and copy-bidders have nothing to read while it matters.

- **Private, and until when:** each bidder's amount, until the reveal window opens.
- **Public throughout:** who bid, how many, when, and the bond. After reveal, every amount.
- **Who can verify the rules:** anyone, from the module's public state.

It follows OpenFour's module rules: one token bound in `init`, a stable `descriptor()`, a
schema that mirrors the params, a view-only `evaluate` that reports an ordinary rejection as
`allowed=false` with ABI-encoded `revertData`. Purchases already made are read from the
preset's CustomData module, as FairLaunch does.

| | Tell, last sealed block | Tell, after settlement |
| --- | --- | --- |
| First draft: took a salt, left it out of the hash | High: 4 of 4 bids recovered | High |
| The module | no finding | Pass |

`docs/openfour-privacy-checklist.md` proposes a privacy section for OpenFour's checklist, one
item per Tell check.

**What is and is not real here.** OpenFourCore is closed source. The module is compiled against
OpenFour's published interfaces and exercised with the `MockFourCore` from OpenFour's own
starter, which is how that starter tests its modules: call `evaluate`, pass the result to
`enforceTradeResult`. It has not run under the real Core, is not registered on any Registry,
and was compiled with solc 0.8.26 without viaIR, not OpenFour's 0.8.24 with viaIR. The token
and CustomData it reads are stubs. It is unaudited.

## The fixtures

`contracts/Fixtures.sol` holds seven sealed-bid launches that share one skeleton
(`LaunchBase.sol`: commit, reveal, pro-rata settlement under a cap). Six leak in one planted way.
The seventh is the reference.

| Fixture | What its builder did | Tell, last sealed block | Tell, after settlement |
| --- | --- | --- | --- |
| NakedHash | `keccak256(abi.encode(amount))` | High: 4 of 4 bids recovered | High, plus Medium: not bound to the bidder |
| WeakSalt | salted with a one-byte counter | High: 4 of 4 bids recovered | High |
| ValueTell | deposit equals the bid | Medium: deposits differ | High: the deposit is the bid |
| PrivateCap | takes a cap in the clear, keeps it `private` | Medium: read from calldata and storage slot | High |
| Copycat | hash omits `msg.sender` | Medium: one commitment, two addresses | High: the copy was accepted |
| FreeOption | silent bidders are refunded in full | nothing yet | Medium: full refund observed |
| Sound | 32-byte salt; bound to bidder, contract and chain; uniform deposit; silence forfeits | no finding | Pass |

NakedHash carries two findings because the flaw has two consequences; the test suite expects
both. The full reports are in `reports/`.

**Simulation.** The fixtures run on a local anvil chain with test assets. The web page replays
the recorded RPC answers; nothing in it is live. No token is minted: `allocation` records what a
real launcher would hand to its token module. The fixtures are unaudited and must not be deployed
for real use.

## How it works

```
core/keccak.mjs   Keccak-256, written out so the auditor has no dependencies
core/rpc.mjs      HttpRpc (live), Recorder (keeps every answer), Replay (answers from a file)
core/audit.mjs    the auditor: address in, findings out
core/report.mjs   the OpenFour report format
contracts/        fixtures, hold-out launches, and openfour/ (the Trade module)
docs/             proposed privacy section for the OpenFour checklist
cli.mjs           command line
scenario/         plays the fixtures on anvil, records them, builds the web bundle
web/              static page; tell.js is core/ joined into one script
test/             end-to-end tests
```

1. Read every log of the address, then the transaction and receipt behind each.
2. Walk the calls in order. A call that carries a high-entropy word is a candidate commitment.
   A later call is a reveal if hashing its arguments, in any order, with or without the sender,
   the contract and the chain id, gives a commitment already on chain. This recovers the hash
   layout without an ABI.
3. Run the checks above against what was public at the chosen block.

RPC methods used: `eth_chainId`, `eth_blockNumber`, `eth_getCode`, `eth_getLogs`,
`eth_getTransactionByHash`, `eth_getTransactionReceipt`, `eth_getBlockByNumber`,
`eth_getStorageAt`, `eth_getBalance`.

## Privacy and threat model

**The adversary** is anyone with a node: a sniper, a competing bidder, the launch creator. They
see calldata, value, logs, storage and balances, in the mempool and on chain. They cannot break
Keccak-256 and do not hold bidders' keys.

**What a sealed launch should protect, and until when:** each bid's amount, until the reveal
phase opens; and the rule that nobody can place a bid that depends on another's.

**What stays public in any design of this kind:** the set of bidding addresses, their number,
the time of each commitment, and every amount after reveal. Tell states this in each report
rather than calling a launch private.

**Who can verify the rules:** everyone. The checks use only public data, and a report can be
reproduced by anyone from the address and block number.

**What Tell itself exposes:** nothing. It reads public data, holds no keys, stores nothing and
sends no transaction. The web page talks only to the RPC endpoint the user types in.

## Tests

`npm test` plays all seven fixtures on a fresh local chain and audits each contract from its
address alone, at two blocks. Eleven tests check that every planted leak is reported with the
right severity and the exact recovered amounts, that no fixture reports a leak it does not have,
that the reference passes, that a recording replays to the same report with no network, and that
an address without code is refused.

Five tests (`test/openfour.test.mjs`) cover the OpenFour module: rejections reach
`MockFourCore` as the module's own errors, a revealed bidder may buy exactly the pro-rata
allocation, `init` runs once, the draft loses all four bids to Tell, and the fixed module
passes.

Tell was written alongside the fixtures, so three more tests (`test/holdout.test.mjs`) use
launches shaped differently on purpose (`contracts/Holdout.sol`): bids that are not round
numbers, a token deposit with packed encoding and other names and argument orders, and a
contract that emits no events. The first version of Tell failed two of the three. Those
failures, and a false alarm on a live token contract, are fixed and now covered.

## Known limitations

- **Hash commit-reveal only.** Launches sealed with FHE or zero-knowledge proofs are out of
  scope; Tell would report that it found no commitment.
- **Direct calls only.** Bids placed through a router or a smart account are counted and
  skipped. (An OpenFour sealed module takes its commits directly, so this does not affect it.)
- **Long ranges need logs.** Over more than 2,000 blocks, transactions are found through
  `eth_getLogs`, so a call that emits no log is missed. Within 2,000 blocks Tell reads the
  blocks themselves and misses nothing.
- **Unconfirmed until a reveal.** Before the first reveal, a "commitment" is any hash-like
  word sent by two or more callers. The report says when that is the case.
- **Behavioural checks need the behaviour.** The cost of silence shows only after someone stays
  silent and settles; binding to the bidder shows only after the first reveal. The report says
  so under "Not checkable at this block".
- **The amount search is a grid.** Tell tries multiples of 0.001 of the native coin up to the
  largest deposit and round numbers of up to three significant digits at any scale, with at most a one-byte salt before any reveal. A bid off the grid is not
  recovered while sealed, and the report prints the search space. Once a reveal shows the
  layout, a commitment with no real salt is reported as High whether or not the grid hit.
- **Past state.** Balance and storage history need an archive RPC. Without one, those checks are
  listed as not made.
- **Public networks.** Every finding so far comes from the local chain. On BNB Smart Chain
  testnet Tell has only been run read-only against a contract that is not a launch (wrapped
  BNB), which it correctly reports as not applicable. Some public endpoints refuse
  `eth_getLogs` or keep no history; Tell narrows the range and says what it could not read.
- **Not a security audit.** A pass says nothing about custody, accounting or access control.

## Misuse

Tell recovers sealed bids, which is what an attacker wants. It does nothing an attacker with a
node cannot already do in a few lines, and the weaknesses it finds are long known. Publishing the
check puts builders and reviewers level with that attacker before a launch goes live, not after.
Tell does not watch the mempool, does not place bids and does not automate acting on what it
finds. Following OpenFour's audit guidance, findings describe the condition, the impact and the
fix.

## Prior work and what is new

The weaknesses are textbook: unsalted commitments, deposits that mirror bids, commitments that
can be replayed, reveals that can be withheld. Static analysers look for security bugs in source
code. What is new here is checking these properties from the address alone, on the data a launch
actually left on chain, read as of the sealed block, and returning the result as a step in
OpenFour's own review format.

## Path to OpenFour

- **Now:** a Trade module written to OpenFour's rules, audited by Tell; a report in the layout
  of OpenFour's `audit.md` that can be attached to a submission pack as written; and a
  proposed privacy section for the checklist.
- **Next milestone:** take the module through OpenFour's own path: fork-deploy on BNB Smart
  Chain testnet, register the preset on the fork Registry, create a token, and run a sealed
  round and a buy under the real Core. Then submit it with Tell's report through the Builder
  Form.

## Licence

MIT. The code was written for this hackathon by Funya, with an AI coding assistant.

Five files under `contracts/openfour/interfaces`, `libraries` and `helpers` are unmodified
copies from `four-meme-community/openfour-docs` (commit `079a45e`), each marked MIT in its
header: `OpenFourTypes.sol`, `ITagDescriptor.sol`, `IOpenFourTradeModule.sol`,
`IOpenFourModuleSchema.sol`, `MockFourCore.sol`. Everything else is original.
