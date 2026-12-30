# Tell

**What a sealed bid still tells.**

Every sealed launch says its bids stay hidden. Tell is the check on that claim. Measured on
twelve sealed-bid contracts that other people deployed and used, the sealed bids told an
observer something before the reveal on eight: the bid itself, a bound on it, or its size.
Every finding was confirmed against the published source.

A sealed-bid launch promises that nobody sees your bid until everyone has bid. Tell takes the
address of such a launch, reads only what is public, and reports what an observer already knows:
often the bids themselves.

It needs no ABI, no source code and no key. It never sends a transaction. The report comes out in
the format OpenFour asks module developers to attach to a submission.

It ships with **Sealed Allocation**, an OpenFour preset that shares out the first tranche of a
launch by sealed bids instead of a race. The preset has run under the real OpenFourCore, on a
fork of BNB Smart Chain testnet made with OpenFour's own fork-deploy script: 41 checks, from
registration to migration, all passing. The flawed first draft that Tell caught is kept beside
it.

Built for the BNB Privacy Hackathon, Four.meme track (*Private Moves, Public Memes*).

- Demo video (2:19): https://youtu.be/yediyk4mFEE (recorded at version 0.1, before the run under the real Core)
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
submitting it, and the reviewer who has to decide whether "sealed" is true. The section it
would add to that checklist is filed with OpenFour:
https://github.com/four-meme-community/openfour-docs/issues/4

## What it checks

| Check | What Tell does | Finding |
| --- | --- | --- |
| Reversible commitment | Hashes candidate amounts under common layouts, and under the real layout once any reveal has shown it, and looks for the commitments on chain | High: bids recovered while sealed |
| Deposit | Compares the value sent with each commitment | Medium if deposits differ; High once reveals prove the deposit is the bid |
| Plaintext beside the commitment | Looks for a bid-sized argument in the commit call, and for the same value in the contract's storage | Medium; High once reveals prove it bounds the bid |
| Binding to the bidder | Learns the hash layout from the reveals and checks whether `msg.sender` is in it; looks for the same commitment from two addresses | Medium; High when a copied bid was accepted |
| Cost of silence | Finds bidders who committed, never revealed and settled, and measures what they got back | Medium when the whole deposit returns |
| Salt size | Measures the largest salt revealed, and the secret of each bid on its own | High if it can be enumerated; Medium under 80 bits; Medium when some bids were sealed with a zero or tiny secret |

Every report also lists what a commit-reveal launch shows however well it is built (who bid, how
many, when, and whether the address has a history), and which checks could not be made at the
block it was read at.

Tell reads the chain *as of a block*. Read at the last block of the commit phase, the report is
what an observer holds while bids are supposed to be sealed.

## Try it

The web page runs the auditor in your browser on nine recorded launches: two round books that
the real OpenFourCore created on a testnet fork, and seven fixtures. Open `web/index.html` (it
works from a local file) or the hosted copy at <https://promptbiblejp.github.io/tell/>.

From the command line, against any RPC endpoint:

```
node cli.mjs 0xYourLaunch --rpc https://your-rpc [--at <block>] [--from <block>] [--progress]
```

The exit code is 0 for a pass and 1 otherwise, so it can gate a submission in CI. A report in which the RPC failed to return a transaction never passes: the one that is missing may be the leak.

To reproduce everything from scratch you need Node.js (developed and tested on version 24) and
Foundry (`forge`, `anvil`). `foundry.toml` pins solc 0.8.26 and builds offline, so that compiler
must already be installed. If it is not, take `offline = true` out of `foundry.toml` for the first
build. Run the build first: the tests read its output.

```
npm run build     # compile the fixtures
npm test          # 82 tests: a local chain, and the committed records (about 3 minutes)
npm run record    # re-record the fixtures, re-audit the kept OpenFour run, write reports/
npm run web       # rebuild web/tell.js and web/recordings.js
```

The auditor, the command line, the page and the tests have no npm dependencies. `openfour/` has
two, used only to compile the preset with OpenFour's settings and to drive the fork run: `solc`
0.8.24 and `ethers`. What they produce is committed (`openfour/artifacts/`, `openfour/record/`),
so `npm test` needs neither. `openfour/README.md` has the steps to repeat the fork run.

## Sealed Allocation, an OpenFour preset

A bonding-curve launch rewards whoever buys first, so the opening is a race that bots win.
Sealed Allocation replaces the race for the first tranche with sealed bids. It reuses the
token, vault, curve and migrate modules of OpenFour's Bonding V1 preset and adds three
contracts (`contracts/openfour/`):

| Contract | OpenFour slot | What it does |
| --- | --- | --- |
| `SealedAllocationData` | CustomData, `module.data.sealed_allocation` | The round book: sealed bids, bonds, each bidder's share, and how much of it the bidder has bought, as Core reports it. |
| `SealedAllocationTradeModule` | Trade, `module.trade.sealed_allocation` | Read-only. Tells Core who may buy and how much, from the round book. |
| `SealedAllocationPresetValidator` | Preset validator | Refuses a launch whose round and sale disagree, then asks the Bonding V1 validator. |

A launch goes through four stages.

1. **Commit.** Each bidder sends `keccak256(abi.encode(amount, salt, bidder, roundBook, chainId))`
   and the same bond as everyone else. Nobody can trade, and a creation that carries a presale
   buy for the creator is refused.
2. **Reveal.** Bidders open their bids. A bid above `maxBid` cannot be opened.
3. **Exclusive window.** Only bidders who revealed may buy, through `Core.buy`, up to their
   allocation: their bid, or their pro-rata share when demand exceeded the offer. The price is
   the curve's.
4. **Public.** Anyone may buy. Bonds are settled: returned in proportion to the allocation the
   bidder bought, forfeited when the bid was never opened.

- **Private, and until when:** each bidder's amount, until the reveal window opens.
- **Public throughout:** who bid, how many, when, the bond, and the round's parameters. After
  reveal, every opened amount.
- **Who can verify the rules:** anyone, from the round book's public state.

| | Tell, last sealed block | Tell, after settlement |
| --- | --- | --- |
| First draft: took a salt, left it out of the hash | High: 4 of 4 bids recovered | High; the bid that was never opened is recovered too |
| The round book | no finding | Pass; the bid that was never opened stays sealed |

Both rows were read from round books that OpenFourCore itself created (next section).

### Under the real OpenFourCore

OpenFour's developer kit ships no source for OpenFourCore; module authors get a `MockFourCore`
to test against. The only way to know a module works under Core is to run it under the
deployed one. `openfour/` takes the preset through OpenFour's developer path:

1. `fork-deploy.mjs` runs OpenFour's `developer/fork-deploy/fork-from-chain.js`, unmodified, on
   a local fork of BNB Smart Chain testnet. That script creates a Registry, a Core, a Tools and
   a FeeRouter owned by a throwaway key, as proxies over the implementations OpenFour deployed
   on testnet. The Core implementation is `0xEDF713d363b481cFB1824De1312c88D0bA541033`, the
   one the public Core proxy on testnet runs.
2. `run.mjs` registers the modules and the preset (`Registry.upsertModule`, `upsertPreset`),
   creates a token (`Core.createToken`), plays a sealed round with four bidders, trades
   (`Core.buy`, `Core.sell`), settles the bonds, buys out the sale and lets Core migrate the
   token. It checks every step and writes `openfour/record/fork-run.json`.

All 41 checks passed. Among them:

- The module code deployed on the fork is byte for byte the committed artifacts, built with
  OpenFour's compiler settings (solc 0.8.24, viaIR, 200 runs).
- `OpenFourTools.getPresetEncodeSchemas` serves the round's schema, and a form encoded by it
  equals `abi.encode(Config)`. A frontend can render the launch form without knowing the module.
- `Core.createToken` is refused with the validator's own error for each broken relation between
  the round and the sale.
- While bids are sealed, `Core.buy` is refused. So is a creation with a creator presale.
- A revealed bidder buys exactly up to the pro-rata allocation; one wei more is refused. Core's
  `afterHook` records the purchase in the round book, in one storage slot. Selling is never
  restricted. Once the round is public a buy writes nothing to the round book.
- Four bidders, four outcomes for the same 0.05 bond: bought the whole allocation, 0.05 back;
  bought a quarter, 0.0125 back; revealed and bought nothing, forfeited; never revealed,
  forfeited. 0.1375 reaches the treasury and the round book is left empty.
- The round does not strand the launch: after the exclusive window the rest of the sale is
  bought out and Core migrates the token, calling `onMigrate` on the round book.
- Tell, pointed at the round book Core created: no bid recovered while sealed, Pass at the end.
  Pointed at the draft: all four bids recovered.

The run also showed three things a mock cannot.

- **A Trade module's reason does not reach the wallet.** OpenFour's developer guide says Core
  bubbles a module's `revertData` unchanged, and the starter's `MockFourCore` does. The Core
  on testnet reverts with the four bytes of `CoreErrTradeRejected()` instead, the error its
  integration guide lists. `OpenFourTools.estimateBuy` does not revert for a buy Core would
  refuse, and neither Core nor Tools has a call that returns the reason. A frontend that wants
  to say "trading opens at 14:00" has to call the Trade module's `evaluate` itself. A
  validator's error does come through `Core.createToken` unchanged.
- **Every trade pays for the preset's name and description.** In each trade the run traced,
  buy or sell, the FeeRouter calls `Registry.getPreset`, which returns the whole preset
  record, strings included. Reading Bonding V1's record costs 34,824 gas inside a trade, and
  each storage slot of text is about 2,250 of that. A preset author who writes a long
  description charges every trader for it, on every trade. Sealed Allocation keeps its name,
  description and version within 31 bytes each, one slot apiece, and costs 30,324 to read.
- **OpenFour's `fork-from-chain.js` can stop on a local node** with "nonce has already been
  used", because ethers reuses an account's nonce for 250 ms. `fork-deploy.mjs` avoids it
  without changing the script, by deciding when blocks are mined.

**What is and is not real here.** The Core, Registry, Tools, token, vault, curve and migrate
code is OpenFour's own, read from BNB Smart Chain testnet. The chain is a local fork, the
Registry and Core proxies belong to a throwaway key, and every asset is a test asset. Nothing
was sent to a public network, and the preset is not on OpenFour's public Registry, where only
OpenFour can put it. Registration used the same Registry calls as the starter's `register.js`,
not that script. The contracts are unaudited.

**Where it departs from OpenFour's checklist, on purpose.** The checklist says state writes are
Core-only. Bidders call `commit`, `reveal` and `settleBond` on the round book directly: a bid
sent through Core would sit in Core's calldata, and Core has no call for an action that comes
before a trade. Those functions move no token and no quote asset. They hold the caller's own
bond and write the caller's own entry.

### What the round costs in gas

From the receipts and traces of the same run (`gas` in `openfour/record/fork-run.json`).

A bidder makes three calls to the round book, once each:

| Call | Gas |
| --- | ---: |
| `commit` | 60,265 |
| `reveal` | 109,207 |
| `settleBond` | 80,342 |

What the round adds to a trade through Core, beside the same trade on Bonding V1:

| Trade through Core | Sealed Allocation | Bonding V1 | Added |
| --- | ---: | ---: | ---: |
| A bidder's first buy in the exclusive window | 594,111 | 533,081 | +61,030 |
| The same bidder's next buy | 474,411 | 430,481 | +43,930 |
| A new buyer once the round is public | 469,064 | 447,533 | +21,531 |
| A sell | 425,214 | 410,835 | +14,379 |

Where the difference comes from, call by call inside one buy:

| Call inside one buy | First buy in the window | Next buy | Once public | Bonding V1 |
| --- | ---: | ---: | ---: | ---: |
| `evaluate` on the Trade module | 58,818 | 58,818 | 39,635 | 15,706 |
| `afterHook` on the round book | 26,456 | 9,356 | 6,140 | none |
| `Registry.getPreset`, called by the FeeRouter | 30,324 | 30,324 | 30,324 | 34,824 |

- **Inside the exclusive window** the Trade module asks the round book four questions, and
  the round book records how much of the allocation the bidder has used: one storage slot,
  written for the first time by the bidder's first buy.
- **Once the round is public** the Trade module asks one question, `publicAt`, and a trade
  no longer writes to the round book. What the round leaves on every later trade of the token
  is about 21,500 gas on a buy and 14,400 on a sell. Most of it is the cost of reaching the
  round book through its proxy: on a buy the Trade module pays it to ask that one question,
  and on a sell Core's `afterHook` pays it with nothing to ask or record.
- **The preset record is cheaper to read than Bonding V1's** (last row). That takes about
  4,500 gas off every trade.
- **The comparison is like for like.** The baseline is Bonding V1 itself, registered once more
  under a new id on the same fork, and a throwaway trade goes first. Both matter. The first
  trade a new FeeRouter routes wrote eight of the FeeRouter's storage slots for the first
  time, and each preset's first trade three; a first write costs about 17,000 gas more than a
  later one. A comparison that lets only one side pay for those is wrong by that much. The
  run checks that, outside the round book, each trade writes as many slots for the first time
  as the trade it is compared with.

### What review changed

Version 0.1 kept the round inside the Trade module and was only ever run against a mock.
Re-reading it the way Tell asks a reviewer to read a launch found four weaknesses. Each is
fixed and has a test.

| Weakness in 0.1 | Now |
| --- | --- |
| A revealed amount had no cap. One bid near 2^256 took the whole offer and made every later reveal overflow, so the honest bidders lost their bonds. | `maxBid` caps a bid; the offer is at most 2^128. |
| Bidding more than you wanted cost nothing, so pro-rata rewarded exaggeration. | The bond returns only in proportion to the allocation actually bought. This prices an unused allocation; a buy that is sold straight back still counts, as listed below. |
| There was no public stage. An allocation left unbought stranded the sale. | After the exclusive window anyone may buy; under the real Core the launch sold out and migrated. |
| The round's state lived in the Trade module, which OpenFour's rules say must only read. | It lives in a CustomData module, and Core records purchases there through `afterHook`. |

A fifth was found while writing this page: a creator could set a reveal window of one second,
so that nobody could open a bid and every bond went to the address the creator named. Each
window now lasts between ten minutes and seven days, enforced by the round book itself and
again by the validator.

### What the mechanism does not do

- It seals amounts, not participation. Who bid, and when, is public from the first block.
- It does not stop one person from bidding with several addresses. Each address posts a bond
  that returns only if its allocation is bought, so the bond prices exaggeration and withheld
  reveals, not extra identities.
- A bidder who watches the first reveals can still decide not to open their own bid. That costs
  the bond.
- The bond counts what a bidder bought in the exclusive window, not what they kept. Selling is
  never restricted, so a bidder can buy the whole allocation, sell it in the same window and
  still get the bond back. An exaggerated bid therefore costs the trading fees and the price
  moved by that round trip, not the bond itself. Counting sells against the allocation would
  close this, at the price of a hook write on every sell.
- An allocation fixes how much a bidder may buy, not the price. The price is the curve's, so
  inside the exclusive window an earlier buyer pays less than a later one.
- If trading in the token is paused during the exclusive window, bidders cannot buy and their
  bonds are forfeited as if they had chosen not to.
- It is not free. Every trade of the token, for as long as it trades, costs more gas than on
  Bonding V1: the figures are under "What the round costs in gas".
- Forfeited bonds go to an address the creator sets, which gives a creator a reason to want
  bidders to fail. The minimum window lengths, and the fact that every parameter is public
  before anyone commits, are the guards. A creator who wants no such incentive can name a burn
  address.

`docs/openfour-privacy-checklist.md` proposes a privacy section for OpenFour's checklist, one
item per Tell check. It is filed with OpenFour as
[openfour-docs issue 4](https://github.com/four-meme-community/openfour-docs/issues/4).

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
contracts/        fixtures, hold-out launches, and openfour/ (the preset's three contracts)
openfour/         the preset built with OpenFour's settings, the fork run, and its record
docs/             proposed privacy section for the OpenFour checklist
cli.mjs           command line
scenario/         plays the launches on anvil, records them, builds the web bundle
web/              static page; tell.js is core/ joined into one script
test/             tests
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

**Sealed Allocation against the same adversary.**

| The adversary tries to | What stops it, and where it is tested |
| --- | --- |
| read a bid from its commitment | A 32-byte salt chosen by the bidder is hashed with the amount. Tell recovers nothing at the last sealed block, on the round book Core created. |
| read a bid from anything else | The bond is the same for everyone and the commit call carries one word. While sealed, the round book and the Trade module answer the same for a large bid, a small bid and no bid. |
| copy someone's commitment | The hash includes the bidder, the round book and the chain id. A copied commitment cannot be opened by the copier. |
| buy before the bidders | `Core.buy` is refused until the reveal window closes, for everyone. A creation with a creator presale is refused. |
| take the whole offer, or break the round, with one huge bid | `maxBid`. A commitment to more cannot be opened and forfeits its bond. |
| win a larger share by exaggerating | The bond returns only in proportion to the allocation bought. |
| watch the reveals, then walk away | The bond is forfeited. |
| as creator: trap the bonds | Windows last between ten minutes and seven days. Anyone may settle a bidder's bond for them; the refund goes to the bidder. A treasury that cannot receive holds up the sweep, never a refund. |

What it leaves open is listed under "What the mechanism does not do".

## Measured on deployed contracts

Fixtures written next to the auditor prove little, so Tell was run, read-only, against sealed-bid
contracts that other people deployed and used: eight on Ethereum mainnet, found by searching
verified sources for commit-reveal auctions with real bids, and four sealed launches on BNB Smart
Chain testnet. For each one the report was compared with the contract's published source, and
on the largest one with the events the contract emitted.

It went badly twice before it went well.

**First round, seven contracts.** On the four testnet launches Tell matched **0 of 12** reveals,
because their commitments begin with a version string, the chain id and the contract address, a
layout the fixtures never used. On one of them it then reported a bidder who had revealed as a
silent bidder who was refunded: a false finding. On mainnet it could not finish at all, because
free endpoints allow 10 to 100 blocks per `eth_getLogs` call and rate-limit hard.

**Second round, five more.** These had been left out as too long or too odd, and none could be
audited as Tell stood. One has an 80,000-block history, more than Tell would read. One emits
every event from another contract, which Tell had no way to be told about. A registrar whose bid and reveal
emit no event showed 0 of 3 reveals. A bid that is a list of prices and quantities, and a bid
that is EIP-712 typed data opened by an operator, were shapes Tell had no way to hash. On the
first ENS registrar it read 0 of 151 reveals, because more than 1,500 bid calls come before the
first reveal and they used up the tries the reveals needed. Along the way Tell said three things
that were wrong: the length of a memo was reported as a bid-sized amount; a collateral amount
was reported as a High "bound" on a bid a million times smaller; and on ENS a bidder was
reported as refunded in full without revealing. The last came from dropped data. Receipts from
before October 2017 carry no status field, and Tell had been discarding 192 of the 1,902 bids
as failed calls, 19 opened ones among them.

After the fixes below, on all twelve:

| Contract | Network | Bids | Opened bids matched | Hash layout Tell learned | Equals the source | Findings, checked against the source |
| --- | --- | --- | --- | --- | --- | --- |
| `KingOfEthBlindAuctions` `0x1e19…5106` | Ethereum | 20 | 18 of 18 (13 by a reveal of their own, 5 that reuse an opened commitment) | `abi.encodePacked(amount, flag, salt)` | yes | High: every opened bid equals the deposit sent with it (the source lets a bidder send more; nobody did). Medium: 11 bids were sealed with a zero secret, 10 of them under one commitment. Medium: the sender is not in the hash. All three hold. |
| `TwoPhaseAuction` `0x9078…18a5` | Ethereum | 7, and 2 calls whose hash was mis-encoded and can never be opened | 5 of 5 | `abi.encode(amount, salt)` | yes | Medium: deposits differ and bound the bid. Medium: the sender is not in the hash. Both hold. |
| `AuctionMaster` `0xc0d9…8254` | Ethereum | 3 | 3 of 3 | `abi.encode(arg, msg.sender, amount, salt)` | yes | High: every opened bid equals the deposit sent with it. Holds. |
| `AuctionMaster` `0x93a3…e35e`, its sister | Ethereum | 3 | 3 of 3, none of them with an event of its own | `abi.encode(arg, msg.sender, amount, salt)` | yes | High: every opened bid equals the deposit sent with it. Holds. |
| Lien `AuctionBoard` `0x0f45…8d40` | Ethereum | 104 | 89 of 89 | `abi.encodePacked(auction id, the list of prices and quantities, a 64-bit random number)` | yes | Medium: the total quantity is sent in the clear. Medium: the random number is 64 bits. Medium: the sender is not in the hash. All three hold. |
| Term Finance bid locker `0x4d7a…7afa`, one auction | Ethereum | 8 locks: 7 bids, one of them replaced | 6 of 6, opened six to a call | `abi.encode(price, nonce)` | yes | Medium, twice: the amount and the collateral are sent in the clear, as the design intends. Medium: the sender is not in the hash. All three hold. |
| `InsuranceAuction` `0x8758…1ec9` | Ethereum | 4 | 4 of 4, opened by an operator in one call | typed data: `abi.encode(TYPEHASH, auction id, bidder, bid size, price, maturity, salt)` | yes, field for field | Medium: the size of the bid is sent in the clear, as the design intends. Holds. |
| First ENS registrar `0x6090…78Ef`, its first 19,500 blocks | Ethereum | 1,902 | 151 of 151 | `sha3(name, owner, value, salt)`, packed | yes | Medium: deposits differ and bound the bid; 79 of the 151 opened bids equal their deposit exactly. Holds. |
| Four sealed launches by other teams | BNB testnet | 14 | 12 of 12 | a version string or none, then `block.chainid, address(this)`, then the arguments with `msg.sender` among them | yes, all four | None, and the sources give no reason for one. |

That is **291 of 291** opened bids matched to their commitment, **12 of 12** layouts equal to
the source, 15 findings that the sources confirm, and no finding the sources contradict. On the
ENS window the counts also equal the contract's own events: 1,902 `NewBid` and 151
`BidRevealed`. Bids that were never opened are shown as sealed.

What the first round took, each now a test in `test/layouts.test.mjs` or `test/rpc.test.mjs`:

- **Constants in the hash.** Tell reads string and 32-byte constants out of the contract's code
  (and out of the implementation behind an EIP-1967 or EIP-1167 proxy, and the first storage
  slots) and tries them at the front of the preimage. The optimizer stores `"sealed-v2"` as a
  nine-byte number and a shift, so the string appears nowhere in the bytecode; Tell rebuilds it.
- **Longer and mixed layouts.** Up to eight arguments in their own order, the sender anywhere
  among them, chain id and contract before or after, and arguments the hash ignores.
- **Several bids opened in one call.** `reveal(uint256[], bool[], bytes32[])`, the shape of the
  BlindAuction in the Solidity documentation, with the bool packed into one byte. Calldata that
  stops short is read as the EVM reads it, with zeros; that is how the zero secrets showed.
- **One address, several bids.** A reveal is matched to the commitment it opens, not to the
  address, and the report counts addresses and bids separately.
- **Labels are not bids.** A round number sent beside the commitment and again beside the
  reveal is no longer taken for a plaintext bid, or for the amount.
- **No guessing about silence.** If later calls look like reveals but no hash of them matches,
  the report says the reveals could not be read. It no longer calls those bidders silent.
- **Nothing dropped quietly.** A transaction the endpoint answers `null` for is asked again; if
  it never comes, the report says how many are missing and the verdict is not a clean pass. The
  same contract had given 3 reveals on one run and 5 on the next before this.
- **Free endpoints.** Log ranges narrow down to 10 blocks, rate limits and gateway errors are
  retried with a growing pause, and `--progress` shows what is being read.

What the second round took, each now a test in `test/shapes.test.mjs`:

- **A bid that is a list.** `revealBids(bytes32, uint64[], uint64)`, sealed as
  `abi.encodePacked(id, list, random)`: each element of the array takes a word, the random
  number its own eight bytes. The largest entry is shown as the bid.
- **Typed data, opened by someone else.** A reveal that names the commitment it opens is
  matched to it whoever sends it. What the hash takes is searched among the words of the
  element, the plain arguments of both calls, the bidder, the chain and the contract, behind
  any 32-byte constant in the code as the type hash, with and without the contract's EIP-712
  domain, which is read through `eip712Domain()`.
- **Calls that emit nothing.** On a long history Tell reads logs, so a bid and a reveal with
  no event of their own were invisible. It now also reads the blocks just before and after
  each call that does emit one.
- **Events from elsewhere.** `--logs-from <address>` names another contract that emits the
  launch's events.
- **A packed owner, and decoys.** `sha3(name, owner, value, salt)` packs the owner into 20
  bytes in the middle of the hash. A bid call that also carries name hashes holds several
  hash-like words; which of them is the bid is settled by what gets opened.
- **Busy launches.** The wider search is tried a few times for each function, and a layout
  once learned is tried on every call, so a thousand bid calls no longer starve the reveals.
- **Old receipts.** Before the Byzantium fork a receipt has no status. Such a call now counts
  as failed only if it used all its gas and left no log.
- **Long histories.** After narrowing, the log range widens again, up to what the endpoint
  last refused, which halves the requests on an endpoint that serves 100 blocks. A timeout
  from the gateway is retried. `--max-requests` and `--max-calls` raise the limits for a
  contract that needs it.
- **Bookkeeping is not a bid.** The offset and the length of a `bytes` argument are skipped.
  A value sent in the clear is called a bound on the bid only when it is within a thousand
  times of it; otherwise it is reported as what it is, a per-bidder amount an observer reads.
- **No forfeit by guesswork.** A silent bidder is said to have forfeited a deposit only when
  the call that returned nothing is one that has paid a revealing bidder back.

What these runs do not show. The cost of silence was not checkable on any of the twelve: no
silent bidder had settled in the blocks read. Bids that reach a contract through another
contract are counted and skipped: four on one `AuctionMaster` and three on the other, where
that path uses a constant salt Tell therefore did not report, 27 calls on the Lien board and 13
on the Term locker. ENS was read for its first 19,500 blocks only, with `--max-calls` raised;
the contract has 1.5 million transactions. Term Finance was read for one auction of the 43
found, and its locker and event emitter were looked up by hand. Tell has no check for a design that lets a bidder reveal while
bidding is still open, which shows that bidder's price early. Token deposits are not compared with bids. Reading the Lien board took 12 to 26
minutes on free endpoints. And one free endpoint answered log queries for blocks from 2015 with
nothing instead of an error, after which Tell reported no commitment at all: it cannot tell a
pruned history from a quiet contract.

## Tests

`npm test` runs 82 tests in about three minutes. It needs `anvil` and the output of
`npm run build`; it needs no network.

- **The auditor, 11 tests** (`test/audit.test.mjs`). All seven fixtures are played on a fresh
  local chain and audited from their address alone, at two blocks: every planted leak is
  reported with the right severity and the exact recovered amounts, no fixture reports a leak
  it does not have, the reference passes, a recording replays to the same report with no
  network, and an address without code is refused.
- **Hold-out launches, 3 tests** (`test/holdout.test.mjs`). Tell was written alongside the
  fixtures, so these use launches shaped differently on purpose (`contracts/Holdout.sol`): bids
  that are not round numbers, a token deposit with packed encoding and other names and argument
  orders, and a contract that emits no events. The first version of Tell failed two of the
  three. Those failures, and a false alarm on a live token contract, are fixed and now covered.
- **Layouts from deployed launches, 9 tests** (`test/layouts.test.mjs`). The shapes Tell got
  wrong on contracts other people deployed (see "Measured on deployed contracts"), rebuilt on a
  local chain: a commitment that starts with a version string, the chain id and the contract;
  two bids from one address; reveals that cannot be read, which must never be reported as
  silent bidders who were refunded; a string the optimizer stores as a shifted number; several
  bids opened in one call with a packed bool, some with a zero secret; calldata that stops
  short; a round number larger than the bid; and an endpoint that answers `null`.
- **More shapes from deployed launches, 9 tests** (`test/shapes.test.mjs`). The second round
  of the same: a bid that is a list, sealed packed with a 64-bit number; a memo whose length
  must not be read as an amount; typed-data bids opened by an operator in one call; a bid and a
  reveal that emit no event, found in the blocks around the call that does; a seal packed with
  the owner in the middle, sent beside decoy name hashes; receipts with no status field; an
  endpoint that serves 100 blocks of logs a request; and the native coin named after the chain
  (ETH on Ethereum mainnet, BNB on BNB Smart Chain).
- **The RPC client, 6 tests** (`test/rpc.test.mjs`). Rate limits and gateway errors are retried
  with a growing pause, a refusal is not retried, the number of parallel requests halves under
  pressure and recovers, and a `retry-after` header is honoured up to 30 seconds.
- **The preset, 26 tests** (`test/openfour.test.mjs`). The six tests OpenFour asks of a new
  module: `init` runs once, only Core writes through the hooks, a context for another token is
  refused, the schema round-trips, Core's path allows and rejects, and the validator passes in
  range and refuses out of range. Then the mechanism at its edges: the first and last second of
  every window, how many questions the Trade module puts to the round book in each stage and
  how many storage slots Core's hook writes, a bid near 2^256, a copied commitment, partial
  fills, bonds, a treasury and a bidder that cannot receive coin, and six random rounds checked
  for the invariants (no allocation above its bid, never more than the offer in total, every
  bond either returned or forfeited). Then the build: the committed artifacts match the
  sources and OpenFour's compiler settings.
- **The records, 18 tests** (`test/record.test.mjs`), with no node at all. The committed run
  under the real Core has every check passing and none missing; the modules that ran are the
  artifacts in this repository; the numbers add up; the gas comparison is like for like, and
  the tables and figures in this file are the ones in the record; Tell, replaying the RPC
  answers kept during that run, reaches the same verdicts offline; every recording on the
  web page replays to the result its label claims; and `web/tell.js`, loaded the way the page
  loads it, audits a recording to the same report as the command line.

The run under the real Core (`openfour/run.mjs`, 41 checks) is not part of `npm test`, because
it needs a fork of BNB Smart Chain testnet. Its result is committed, and the tests above fail
if the sources, the artifacts and that record stop agreeing.

## Known limitations

- **Hash commit-reveal only.** Launches sealed with FHE or zero-knowledge proofs are out of
  scope; Tell would report that it found no commitment.
- **Direct calls only.** Bids placed through a router or a smart account are counted and
  skipped. (An OpenFour sealed round takes its commits directly, so this does not affect it.)
- **Long ranges need logs.** Over more than 2,000 blocks, transactions are found through
  `eth_getLogs`, so a call that emits no log is missed. Within 2,000 blocks Tell reads the
  blocks themselves and misses nothing.
- **Unconfirmed until a reveal.** Before the first reveal, a "commitment" is any hash-like
  word sent by two or more callers. The report says when that is the case.
- **Behavioural checks need the behaviour.** The cost of silence shows only after someone stays
  silent and settles; binding to the bidder shows only after the first reveal. The report says
  so under "Not checkable at this block".
- **The amount search is a grid.** Tell tries multiples of 0.001 of the native coin up to the
  largest deposit and round numbers of up to three significant digits at any scale, with at
  most a one-byte salt before any reveal. Layouts with that salt are searched more coarsely:
  the step grows tenfold until the search fits its budget (0.01 in the recorded runs), and the
  round numbers are left out. A bid off the grid is not recovered while sealed, and the report
  prints the search space. Once a reveal shows the layout, a commitment with
  no real salt is reported as High whether or not the grid hit.
- **Past state.** Balance and storage history need an archive RPC. Without one, those checks are
  listed as not made.
- **Public networks.** Tell has been run read-only against twelve deployed contracts on Ethereum
  mainnet and BNB Smart Chain testnet; the results and what they leave out are under "Measured
  on deployed contracts". The findings on the Sealed Allocation draft come from a local chain
  and a local fork. Some public endpoints refuse `eth_getLogs`, cap it at a few blocks or keep
  no history; Tell narrows the range, retries, and says what it could not read. An endpoint that
  answers an old range with nothing, and no error, it cannot tell from a quiet contract.
- **Layouts it does not rebuild.** A hash that mixes in a value kept deep in storage, typed
  data whose fields are not among the public values Tell tries, or more than eight arguments. The report then says
  that the reveals could not be read.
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

- **Done:** a preset written to OpenFour's rules, registered and run under the real Core on a
  fork of BNB Smart Chain testnet, from `createToken` to migration; Tell's report on it in the
  layout of OpenFour's `audit.md`, which can be attached to a submission pack as written; and a
  proposed privacy section for the checklist, filed with OpenFour as openfour-docs issue 4.
- **Next:** the same run on public BNB Smart Chain testnet, which OpenFour's fork-deploy script
  supports and which needs only test BNB; registration through the starter's `register.js`;
  then `pack-submit.js` and the Builder Form, with Tell's report attached.

## Licence

MIT. The code was written for this hackathon by Funya, with an AI coding assistant.

Seven files under `contracts/openfour/interfaces`, `libraries` and `helpers` are unmodified
copies from `four-meme-community/openfour-docs` (commit `079a45e`), each marked MIT in its
header: `OpenFourTypes.sol`, `ITagDescriptor.sol`, `IOpenFourTradeModule.sol`,
`IOpenFourModuleSchema.sol`, `IOpenFourCustomDataModule.sol`, `IOpenFourPresetValidator.sol`,
`MockFourCore.sol`. Everything else is original.
