# Independent design and interoperability

Open Ambilight Studio and Classic are independent projects. Vendor and artist names identify external products, published references, credited works and user-supplied data. No affiliation, certification, sponsorship or endorsement is claimed. Product names and marks belong to their respective owners.

## How to decide what to build

Start with the operator’s task. Describe the inputs, actions, expected result and failure cases in our own words. Write the test with an invented rig and cue list. Design the interaction around the Studio timeline, preview, change review and undo, or around Classic’s strip controls. Keep a link to the public source of any interoperability requirement.

| Operator need | Keep | Design independently |
| --- | --- | --- |
| Program a cue | Familiar working terms such as GO, tracking, dimmer, pan, tilt and cue list | Control layout, icons, interaction sequence, defaults, examples and help |
| Adapt a show to a touring plot | Standard MVR and GDTF field names, UUIDs, units and equipment identifiers | Our representation, import diagnostics, transform comparisons and edit review |
| Contact an external desk | Exact OSC paths, type tags and protocol names where needed | Our adapter, prompts, error text and controls. Identify the product only where the operator chooses the target or needs a compatibility limit |
| Make a look from a reference | Musical phrasing, motion, color relationships, constraints and authorized user material | New names, timing, choreography and editable settings. Keep credits and imported IDs intact |

A familiar word can still function as a brand. Prefer a clear task label when a product name adds no information. Classic uses **Strip symmetry** and **Stepped Color Bump**. Its saved keys remain stable. The OSC composer retains product-specific examples. Read the [verified scope of the adapters](show-control.md) before specifying a connection. There is no native MA-Net3 or Eos console session, VWX editor or console project loader.

## Source review

| Source | Decision for this project |
| --- | --- |
| [MVR and GDTF specifications](https://github.com/mvrdevelopment/spec) and [joint SDK tests](https://github.com/mvrdevelopment/libMVRgdtf/blob/9f5a6420c72f24fdd249cfe8133f257026c5590b/unittest/MvrUnittest.cpp) | Review identifier relationships across an export and reimport. Our [synthetic test](../src/studio/__tests__/mvrRevision.test.ts) checks class and mapping links through an edit. The [SDK license](https://github.com/mvrdevelopment/libMVRgdtf/blob/master/LICENCE.md) has its own format, redistribution and trademark conditions. Our implementation does not embed the SDK. |
| [ETCLabs lighthack source](https://github.com/ETCLabs/lighthack/blob/master/box_1/box_1_src/box_1_src.ino) and [license](https://github.com/ETCLabs/lighthack/blob/master/LICENSE) | Compare outgoing commands, incoming feedback and idle detection. The [local OSC monitor](../scripts/show_control.py) reports received traffic separately. A local send alone cannot establish a response. |
| [grandMA3 OSC documentation](https://help.malighting.com/grandMA3/2.5/HTML/remote_inputs_osc.html) and [ETC Eos OSC dictionary](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/OSC_Dictionary.htm) | Preserve case-sensitive addresses and payload types. Verify locally using generated messages. No console code, hardware unlock or proprietary session emulation is needed. |
| [Vectorworks SDK examples license](https://github.com/VectorworksDeveloper/SDKExamples/blob/master/LICENSE) | Public visibility alone does not authorize bundling examples. Check the specific SDK grant before implementing a plug-in or redistributing any code. |

Read the terms for the specific installed edition and version before inspecting proprietary software. For this project, use published documentation, authorized interchange files and separately licensed source. Keep proprietary code, decompiler output, vendor sample libraries and restricted materials out of source, issues, screenshots, AI prompts and training data. If an essential interoperability fact is missing, document the precise gap, request interface information from the vendor and review applicable rights before proceeding.

- [MA Lighting’s license](https://www.malighting.com/files/malighting/user_upload/Rechtstexte/EULA.pdf#page=2) restricts reverse engineering and source derivation, subject to stated exceptions.
- Vectorworks offers [different licenses](https://www.vectorworks.net/en-US/legal). The [trial](https://download2.vectorworks.net/www_misc/licenses/EULA_TRIAL.html) limits use to evaluation, review or authorized training. Both it and the [professional terms](https://download2.vectorworks.net/www_misc/licenses/EULA_PROFESSIONAL.html) restrict source discovery and describe narrow interoperability conditions.
- [ETC directs users to the Eos installer agreement](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Eos_Family_End_User_License_Agreement). Third-party license lists alone do not establish the application license.

## Before sharing a project

A file format and the content it carries have separate rights. Keep source records for the show, plot, artwork, model library, fixture profiles, text, media and permissions. Include required credits, restrictions and notices with any authorized handoff. An application license or an exported file alone cannot establish those rights.

- **Changes only · JSON** sends the UUID of each edited fixture and the new values for changed fields. The recipient needs the original plot. Check that the edits and identifiers themselves can be shared.
- **Save revised MVR** preserves original profiles, models and attachments. Use it when the recipient can receive the complete file.
- **Production ZIP** contains reusable show data and may include scenery, profiles, lyrics, notes and contact information. Review these separately from application code. See [production exchange](production-exchange.md).

## Release review

1. Record new source URLs, versions, permissions, modifications and attribution requirements in the change that uses them. If copying is authorized, preserve required notices and check license compatibility.
2. Use synthetic fixtures in automated tests. Keep authorized private references outside the repository or under the ignored `local-reference/` directory. Never put them in `public/`, which Vite copies to the site. Review staged files and screenshots before publishing.
3. Run `node --test scripts/test_distribution.mjs scripts/test_third_party_notices.mjs`. Both repositories run these checks in CI. They flag selected filenames and preset labels and verify dependency notices. They cannot identify every copied work, resolve licenses or establish trademark clearance.
4. Inspect [Studio notices](https://eric-rolph.github.io/open-ambilight/third-party-notices.txt) and [Classic notices](https://eric-rolph.github.io/open-ambilight-classic/third-party-notices.txt) after publishing. Source distributions and standalone components may have additional obligations.

## Scope of the review

The December 2026 review examined Studio and Classic source, presets, product references, distributed assets and publicly available interface material. The [earlier workflow study](console-study.md) records observations of example files. It is not a grant to redistribute those examples. No vendor application was decompiled for this review. No legal opinion, patent search, full brand clearance, private source comparison or certification of prior license compliance is provided.

For U.S. background, the [Copyright Office’s software guidance](https://www.copyright.gov/register/tx-programs.html) distinguishes functional concepts from protected expression. [17 USC §1201(f)](https://www.law.cornell.edu/uscode/text/17/1201#f) concerns limited interoperability circumstances. [15 USC §1125(a)](https://www.law.cornell.edu/uscode/text/15/1125#a) addresses confusion over affiliation, origin or sponsorship. A license, a copyright exception and a trademark assessment answer different questions.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
