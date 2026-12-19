# A privacy section for the OpenFour module checklist

OpenFour's AI security audit (`developer/skills/openfour-developer/audit.md` in
`four-meme-community/openfour-docs`, read at commit `079a45e`) has checklist sections for
General, Curve, Trade, CustomData, Migrate, Vault, Token and Composition. None of them asks
what a module reveals. This is a proposed section in the same style, for any module that seals,
hides or delays information. Each item names the Tell check that tests it.

## Proposed section

Privacy (only for modules that claim to hide something):

- [ ] The module states what stays hidden, from whom, and until when
- [ ] A commitment includes a secret of at least 128 bits chosen by the user; the amount is never the only unknown — *Tell: reversible commitment, salt size*
- [ ] A commitment includes `msg.sender`, the module address and the chain id — *Tell: binding to the bidder*
- [ ] Every argument the user supplies as a secret is actually hashed — *Tell: reports arguments the hash ignores*
- [ ] Value, deposits and bonds sent with a sealed action are the same for every user — *Tell: deposit*
- [ ] No bid-dependent value is passed in calldata or kept in storage before reveal; `private` is not treated as hidden — *Tell: plaintext beside the commitment*
- [ ] Withholding a reveal costs the user something — *Tell: cost of silence*
- [ ] The module documents what remains public by design: participants, their number, timing, and amounts after reveal

## Severity, mapped to OpenFour's table

| Level | Privacy meaning | Gate |
| --- | --- | --- |
| High | A hidden value is recovered, or proven recoverable, from public data before it should be | Must fix; block submit |
| Medium | A hidden value is bounded, or a user gains an edge the sealing was meant to remove | Fix or accept in writing |
| Low / Info | Public by design and documented | Record only |

## Where a sealed module sits in OpenFour

`IOpenFourTradeModule.evaluate` is view-only and Core is the only writer on the trade path, so
a sealed round cannot run inside `buy`: the amount is in the call. In this repository's
`SealedAllocationTradeModule`, bidders call `commit`, `reveal` and `settleBond` on the module
directly, and `evaluate` only reads the outcome when Core routes a buy. Those direct calls are
what Tell reads, which is why it needs nothing from Core.

## Worked example

`reports/SealedAllocationDraft.sealed.md` — the first draft of the module. It took a salt and
left it out of the hash. Tell recovered all four bids while they were sealed.

`reports/SealedAllocationTradeModule.final.md` — the fixed module. No finding; the report lists
what stays public.
