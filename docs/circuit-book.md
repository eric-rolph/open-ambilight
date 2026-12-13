# Circuit schedule

Open **Show file → Stage & patch → Circuit schedule** in Design. The schedule reads fixture numbers, circuit names, recorded wattages, cable lengths and DMX allocations from the current show. It includes muted fixtures. Filtering narrows the fixture list while keeping the circuit totals and full schedule visible.

## Update the plot

1. Choose a circuit or **All circuits**. Search by fixture name, group, starting address such as `2.031`, or fixture number such as `#42`. Select a row to mark it. The header checkbox selects every match across pages. Changing the filter or circuit clears the selection.
2. Enter a circuit, watts per fixture or cable length per fixture in metres. Blank fields preserve those values. Use **Unassign** to clear the circuit. **Stage edits** updates the totals and shows previous values in the changed cells.
3. Filter to **Edited fixtures** and review the results. Undo and Redo in the schedule walk through the draft, including its budgets. **Apply** commits all fixture edits as one Studio change. Studio Undo restores the previous fixture records.

## Read the totals

- **Known W** sums the entered fixture wattages. Zero watts means unknown. A circuit is **Incomplete** when a wattage is missing or the fixtures have no assignment.
- **Cable recorded** sums the lengths entered on the fixtures. This is separate from their positions in the plot.
- **Patch issues** counts affected fixtures. The DMX column gives start and end addresses. Use the [Patch Studio](patch-studio.md) to resolve overlapping allocations and review the revised plot.

## Compare planning budgets

Choose a named circuit and enter its **Planning budget W**. Click **Set**. The **Over budget** count covers circuits whose known wattage already exceeds the entered budget. A circuit can be both over budget and incomplete. No budget is assumed for an unlisted circuit. This is a planning comparison only. It cannot determine breaker capacity, verify electrical safety or certify the design.

**Save budgets** downloads a separate JSON file. **Load budgets** replaces the draft budgets and reports how many match this plot. Names must match exactly, including case. **Apply** retains the budgets by circuit name for other projects opened in the same tab until Studio reloads. They stay outside the show file and Studio’s project undo history.

**CSV** exports the entire staged schedule, including all circuit summaries, budget flags, fixture details and patch issues. Save it before applying to share a proposed change for review.
