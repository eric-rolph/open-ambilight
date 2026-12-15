# Patch independent GDTF breaks

### Check channel dependencies

Studio checks [GDTF relations](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md#relation) before activating an imported map. The supported virtual dimmer case has one linear virtual intensity multiplied into each of the three physical RGB channels on one geometry. Studio already scales those colors by intensity. It checks all three links so the intensity is applied once. An incomplete group, an unsupported link to a mapped channel or an unresolved mode dependency requires review. Declarations on inactive slots are useful for inspection. This check does not evaluate arbitrary graphs or reconstruct every manufacturer mode.

### Independent addresses

A DMX break groups a fixture’s channels under a separate patch address. A fixture with two independent panels could have one break for each panel. The [GDTF specification](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) places the break on each DMX channel. An omitted break defaults to 1. A geometry reference can also supply a break using the special value `Overwrite`. That extra indirection requires its own mapping.

## Try a standalone import

1. Disconnect lighting output. In **Patch → Profiles**, import the manufacturer’s `.gdtf` file. [Patch Studio](patch-studio.md) uses the same reader.
2. A supported mode called *Panel* with two breaks creates two drafts, *Panel · Break 1 of 2* and *Panel · Break 2 of 2*. Add a separate muted fixture for each draft. Both belong to one hardware mode. Check for any omitted break before continuing.
3. Compare each draft to the channel chart for that mode, including slot order, high and low bytes, cell order, reserved space and the meaning of zero. A gap in the offsets consumes a channel. Off sends zero.
4. Enter each break’s actual universe and start address. For example, two 512-slot breaks might occupy U11 and U12 from slot 1. Check for overlaps and verify the output routes. Label the fixtures so they can be selected together. Save the show to retain the address assignments.

Each draft has its own channel map and review state. Studio does not automatically link controls, combine housings in 3D, coordinate one master dimmer across multiple breaks or infer power loads and cable assignments. Count shared hardware once in the electrical plan.

## Scope

The standalone reader supports up to 32 consecutive numbered breaks per mode, starting at 1, with up to 512 slots per break. These are Studio limits. Every break must pass profile validation independently, including a usable intensity or color channel. The reader checks the full mode before offering any break. Missing, overlapping, unsupported or dependent channels can exclude that mode while other valid modes remain available. The file has a 256-break expansion budget and a 16 MiB limit for expanded split declarations.

Separate break drafts exclude geometry references, linked relations, mode-dependent switches and known specialist effect identifiers. Single-break profiles retain the existing one-level reference reader. A valid draft does not establish hardware compatibility. The [MVR reader](production-exchange.md#independent-dmx-breaks) accepts complete independent modes with a matching address for every break. It never substitutes the first part of a split mode.

Run `npm test -- gdtfBreaks fixtureImportGuards mvrReview mvrBreaks` to check draft numbering, independent fine offsets, 1,024 slots, rejected partial mappings, muted assignments and embedded profile matching.

## Review motor direction and direct mixing

Single-break GDTF import can preserve decreasing travel for independent 8-bit or 16-bit centered pan and tilt functions and for zoom endpoints between 2° and 60°. Read the degree endpoints in DMX order before enabling a fixture. Verify direction, allowed travel and the installed mode separately.

One supported conditional RGBW layout has a virtual color wheel with an explicit open slot at zero. Its four 16-bit emitter functions operate at zero only. The reader checks the inactive alternatives, master and wheel declarations. Studio requires the wheel to stay Off at zero. Console preview suppresses this mix when the incoming wheel is nonzero. This does not provide general switched-channel support.

The grandMA3 onPC 2.5.1 demo MVR loaded 119 muted fixtures and 54 scenic objects in a local software test. The browser matched all 119 fixture IDs on revision, applied a single 250 mm shift and restored the show with Undo. This is file interoperability only. The sample remains on the machine where it was installed.
