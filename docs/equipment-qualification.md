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
4. Reissue the sheet after changes. Reconcile the affected units and their evidence separately. Studio never reads the worksheet back as approval or enables output from its contents.

Only patched lighting units appear. Simulated effects, laser and pyrotechnic systems are outside the worksheet’s scope. The export confers no equipment qualification or clearance for live use.
