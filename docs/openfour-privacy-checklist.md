# A privacy section for the OpenFour module checklist

OpenFour's AI security audit (`developer/skills/openfour-developer/audit.md` in
`four-meme-community/openfour-docs`, read at commit `079a45e`) has checklist sections for
General, Curve, Trade, CustomData, Migrate, Vault, Token and Composition. None of them asks
what a module reveals. This is a proposed section in the same style, for any module that seals,
hides or delays information. Each item names the Tell check that tests it.

## Proposed section

Privacy (only for modules that claim to hide something):

- [ ] The module states what stays hidden, from whom, and until when
- [ ] A commitment includes a secret of at least 128 bits chosen by the user; the amount is never the only unknown — *Tell: reversible commitment, salt size (Tell reports a salt under 80 bits; 80 to 127 bits is for the reviewer to judge)*
- [ ] A commitment includes `msg.sender`, the module address and the chain id — *Tell: binding to the bidder*
- [ ] Every argument the user supplies as a secret is actually hashed — *Tell: reports arguments the hash ignores*
- [ ] Value, deposits and bonds sent with a sealed action are the same for every user — *Tell: deposit*
- [ ] No bid-dependent value is passed in calldata or kept in storage before reveal; `private` is not treated as hidden — *Tell: plaintext beside the commitment*
- [ ] Withholding a reveal costs the user something — *Tell: cost of silence*
- [ ] The module documents what remains public by design: participants, their number, timing, and amounts after reveal

Sealed rounds (found by review of this repository's own preset; Tell does not check these):

- [ ] A revealed amount has a cap, so one bid can neither absorb the round nor overflow its totals
- [ ] Overstating a bid costs something, so a pro-rata rule does not reward exaggeration
- [ ] Windows set by the creator have a floor and a ceiling, so a reveal cannot be made impossible and deposits cannot be held without end
- [ ] The round ends in open trading, so an allocation left unbought cannot strand the sale

## Severity, mapped to OpenFour's table

| Level | Privacy meaning | Gate |
| --- | --- | --- |
| High | A hidden value is recovered, or proven recoverable, from public data before it should be | Must fix; block submit |
| Medium | A hidden value is bounded, or a user gains an edge the sealing was meant to remove | Fix or accept in writing |
| Low / Info | Public by design and documented | Record only |

## Where a sealed round sits in OpenFour

`IOpenFourTradeModule.evaluate` is view-only and Core is the only writer on the trade path, so
a sealed round cannot run inside `buy`: the amount is in the call. In this repository's Sealed
Allocation preset the round lives in the CustomData module, `SealedAllocationData`. Bidders
call `commit`, `reveal` and `settleBond` on it directly; Core records in it, through
`afterHook`, what each bidder buys during the exclusive window; and the Trade module,
`SealedAllocationTradeModule`, only reads it when Core routes a buy. Those direct calls are
what Tell reads, which is why it needs nothing from Core.

That is a deliberate departure from one line of the General checklist, "State writes are
Core-only". A bid sent through Core would sit in Core's calldata, and Core has no call for an
action that comes before a trade. The direct calls move no token and no quote asset: they hold
the caller's own bond and write the caller's own entry. A reviewer who lists a sealed module
has to accept that departure, and the section proposed above is what they can ask for in
return.

## Worked example

Both reports were made on round books that OpenFourCore itself created, on a fork of BNB Smart
Chain testnet (`openfour/record/`).

`reports/SealedAllocationDraft.sealed.md` — the first draft of the round book. It took a salt
and left it out of the hash. Tell recovered all four bids while they were sealed.

`reports/SealedAllocationData.final.md` — the round book as shipped. No finding; the report
lists what stays public.
