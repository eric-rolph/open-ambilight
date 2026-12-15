# Equipment qualification worksheet

Open [Control coverage → Protocols](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols) and choose **Equipment check · CSV**. To include network destinations, review a plan in **Universe routing** first. The export runs locally and sends no packets. It records the current project and leaves all operator evidence blank.

## Read the worksheet

- Each row covers one fixture’s occupied slots on one Studio universe. Use **Fixture ID** and **Span** to group split strips. **Total slots** and **Cells** repeat on every span. Count each fixture once. Disabled fixtures keep their allocation. An invalid patch blocks export.
- **Studio range** uses one-based universes and inclusive channel limits. **Destinations** shows each planned Art-Net port address or sACN universe and its receiver. Multiple destinations are separated by a vertical bar. A mirror alone cannot establish failover. **No route plan** means no plan was supplied. **Unrouted** means the supplied plan has no route for that universe.
- **Catalog ID**, manufacturer, model and mode describe the selected map. **Unmapped slots** and **Fixed slots** are one-based offsets within that map. Review those offsets against the applicable fixture chart. Generic modes need independent identification.
- A blank check calls for an observation. **N/A** means that Studio’s map has no corresponding control. A device may offer additional functions. Keep unsupported functions separate from the tested scope.
- **Assignment tag** is a short comparison aid covering the fixture identity, enabled state, patch, channel map, orientation and entire selected route plan. A change to any route can change all tags. The tag cannot attest authenticity, equipment identity or software version. Retain the original show and route file with the worksheet.

## Record the evidence

1. Keep the CSV with the exact show revision. Import as UTF-8 comma-separated text to preserve IDs and labels. It can contain private venue addresses.
2. Use [Inspect inventory](rig-discovery.md) alongside the sheet. Record serial or UID, firmware, actual mode, observed address and routing independently. Mark discrepancies and unobserved items explicitly.
3. Have the venue’s qualified team enter results from its approved equipment tests. Record observations for each applicable parameter and signal-loss recovery. Identify the operator, UTC time, disposition and supporting evidence. Record outstanding work in **Notes**.
4. Reissue the sheet after changes. Reconcile the affected units and their evidence separately. Studio never enables output from a worksheet.

## Review a returned sheet

Choose **Review completed CSV** beside the export. Use the original column order. Rows can be sorted. Preserve fixture IDs, spans, assignments, routing and all supplied **N/A** cells. Record each applicable result, including individual optical drives, operator, UTC timestamp such as `2026-12-15T18:00:00Z` and an evidence reference. Enter **Pass** in Disposition only for a span that passed the operator's tests. Use a different disposition to keep it flagged. Notes are optional.

The comparison flags missing and duplicate spans, stale assignments, absent routes, incomplete fields, invalid timestamps and non-passing dispositions. A filled record cannot establish whether free-text observations are accurate, identify actual hardware or authenticate the operator. Verify the original evidence independently. The searchable local review omits the observation text and evidence references. Exported summaries can still identify fixtures and locations.

Only patched lighting units appear. Simulated effects, laser and pyrotechnic systems are outside the worksheet’s scope. The export confers no equipment qualification or clearance for live use.

## Compare the worksheet against discovery

After **Review completed CSV**, choose **Compare RDM inventory** and open a [discovery report](rig-discovery.md) from the same setup. The additional check reads local files. It does not query or modify equipment. Simulated inventories remain marked in the review and export.

- Enter a static responder UID in **Serial or UID**, with or without a colon. For example, `7FF0:00000001`. A UID reused across different Studio fixtures flags every affected row. A serial number alone cannot match a UID.
- Use the reported firmware label or decimal software version ID for **Observed firmware** and the active personality label or decimal personality number for **Observed mode**. Studio compares these to the discovery report. Check the Studio mode against the actual manufacturer's chart separately.
- A matching ArtRdm record requires an unambiguous UID, conventional lighting category, single span, matching address and footprint, gateway and port, and manufacturer and model names. Renamed models need manual review. Matching one reported route cannot verify other destinations or mirrors.
- RDMnet physical endpoint records can confirm discrepancies in slot and identity data. Routing stays open for manual review because a broker address does not identify the lighting receiver. Multiple sightings, missing fields, overlaps and unsupported cases remain flagged.

Use **Inspect inventory** separately for device warnings. A snapshot has no freshness or authenticity guarantee. The summary omits UIDs and raw evidence references. No comparison enables output.
