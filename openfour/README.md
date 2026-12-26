# Sealed Allocation under the real OpenFourCore

OpenFour's developer kit ships no source for OpenFourCore. It gives module authors a
`MockFourCore` to test against, and a mock can only agree with what its author expected of
Core. This folder runs the preset under the Core implementation that OpenFour deployed on BNB
Smart Chain testnet, and keeps the result.

Nothing here touches a public network except to read it. The chain is a local fork, the keys
are made on the spot, and every asset is a test asset.

## What is here

| Path | What it is |
| --- | --- |
| `build.mjs` | Compiles `contracts/openfour/` with the settings of OpenFour's starter (`developer/startup/hardhat.config.js`: solc 0.8.24, optimizer 200 runs, viaIR). |
| `artifacts/` | The committed build: ABI, bytecode, and a hash of every source. `npm test` fails if a source changes without a rebuild. |
| `fork-deploy.mjs` | Runs OpenFour's own `developer/fork-deploy/fork-from-chain.js`, unmodified, against a local fork. |
| `run.mjs` | Registers the modules and the preset, creates a token, plays a sealed round, trades, settles, migrates. Checks each step. |
| `record/fork-run.json` | The record of the last run: every check with what was observed, every address, code hashes, transaction hashes, and the gas of every transaction. |
| `record/*.recording.json` | The RPC answers Tell received from the fork while auditing the two round books. `npm test` replays them offline. |
| `record/*.md` | Tell's reports on the two round books, at the last sealed block and at the end. |

One setting is this folder's choice: `evmVersion: paris`. The starter's config does not name
one. OpenFour's own module artifacts in the kit contain no `PUSH0`, which is what `paris`
produces, so the build targets the same EVM as the modules it runs beside.

## Repeat it

You need Node.js (written on version 24), Foundry's `anvil`, `git`, and read access to a
public BNB Smart Chain testnet RPC. No key, no test BNB, no account.

```
# 1. OpenFour's developer kit, at the commit this was run with (anywhere outside this repository)
git clone https://github.com/four-meme-community/openfour-docs
cd openfour-docs
git checkout 079a45e9c3358c9f357c84f336c7d915c9f0e9fc
cd developer/fork-deploy
npm ci --no-workspaces            # the script's two dependencies: dotenv and ethers

# 2. in another terminal: a local fork of BNB Smart Chain testnet
anvil --fork-url https://bsc-testnet.publicnode.com --chain-id 97 --port 8597

# 3. in this folder
npm install                       # solc 0.8.24 and ethers
npm run build                     # optional: rebuilds artifacts/ (about 25 seconds)
node fork-deploy.mjs --kit <path to openfour-docs>     # about 4 minutes
node run.mjs                                           # about 1 minute
```

`fork-deploy.mjs` writes the throwaway key and the new addresses to `.fork/`, which is not
committed. `run.mjs` prints one line per check and ends with the count; it overwrites
`record/`. A new run forks a later block and makes new addresses, so the record changes while
the checks stay the same. Start a new fork for each run: the gas section of the record
describes the first trades a new FeeRouter routes, and on a fork that has been run on before
they are no longer the first.

## What the two steps do

**`fork-deploy.mjs`.** OpenFour's `fork-from-chain.js` reads the public testnet deployment and
creates a Registry, a Core, a Tools and a FeeRouter owned by the key it is given, as proxies
over the implementations already on chain. Its README lists a local Anvil fork of BSC testnet
as a supported target. This file gives it a key that exists only inside the fork, and decides
when blocks are mined (see below). It changes nothing in the script.

**`run.mjs`.** The same Registry calls as the starter's `register.js` (`upsertModule`,
`upsertPreset`), made directly: three module implementations, the validator chained to the
Bonding V1 validator, and two presets, one with the round book and one with its flawed first
draft. Then `Core.createToken` for each, one sealed round with four bidders, `Core.buy` and
`Core.sell`, the bonds, a buy-out of the sale and the migration. Tell audits both round books
through the same RPC, as of the last sealed block and as of the end.

## Four things the run showed

**Core does not pass on a Trade module's reason.** OpenFour's developer guide
(`docs/developer-guide.md`) says that when a module answers `allowed = false`, Core calls
`OpenFourTypes.revertIfDisallowed`, "which bubbles `revertData` unchanged". The starter's
`MockFourCore` does exactly that. The Core on testnet does not: for each of this module's
three rejections its whole revert data was the four bytes of `CoreErrTradeRejected()`, the
error the integration guide lists for a rejected trade. So a module tested only against the
mock looks as if its messages reach the user. `OpenFourTools.estimateBuy` does not revert for
a buy that Core would refuse, and neither Core nor Tools has a call that returns the reason.
A frontend has to call the Trade module's `evaluate` itself to show why a trade is closed and
when it opens. The record keeps both answers for every refusal, in the form
`Core: CoreErrTradeRejected, revert data 0x...; module: SealedRoundOpen(...)`. A validator's
error, by contrast, does come through `Core.createToken` unchanged.

**Every trade reads the preset's strings.** In each buy and sell the run traced, the FeeRouter
calls `Registry.getPreset(presetId)` once, and that call returns the whole preset record:
name, description and version as well as the module ids. Inside a trade it cost 34,824 gas
for Bonding V1, whose description is longer than one storage slot, and 30,324 for this
preset, whose three strings are 31 bytes or shorter and so take one slot each. That is about
2,250 gas per slot of text, paid by every trader on every trade for as long as the preset is
used. Both numbers are in the record under `gas.presetRecord`.

**A new fork's first trades are not typical trades.** `fork-from-chain.js` deploys a new
FeeRouter. The first trade it ever routes wrote eight of its storage slots for the first time,
and the first trade of each preset three, and a first write costs about 17,000 gas more than a
later one. So comparing "this preset's first buy" with "Bonding V1's first buy" on a new fork
measures which of the two came first. An earlier version of `run.mjs` made that comparison
and overstated the round's cost by about 100,000 gas. `run.mjs` now sends a throwaway trade
first, takes as its baseline a Bonding V1 preset registered under a new id, so that both
sides make a preset's first trade, and checks that outside the round book each trade writes
as many slots for the first time as the trade it is compared with (`gas.trade`).

**`fork-from-chain.js` can stop on a local node.** It creates its provider with ethers'
defaults, and ethers reuses an account's nonce for 250 ms. A local node can mine a transaction
and report it sooner than that, and the next transaction is then refused with "nonce has
already been used": at the second deployment in both runs tried with anvil's instant mining,
and in one run out of three with one-second blocks. `fork-deploy.mjs` switches mining off
while the script runs and mines a block only once a transaction has waited 400 ms. Whether the
same can happen against the public testnet was not tested.

## What this is not

- Not a deployment on public BNB Smart Chain testnet. The same two steps would run there with
  a funded test key; that has not been done.
- Not a listing. The preset is on a Registry owned by a throwaway key. Only OpenFour can put a
  preset on the public Registry.
- Not `register.js`. Registration here uses the same calls, not that script, so no preset JSON
  is shipped.
- Not an audit of the contracts.
