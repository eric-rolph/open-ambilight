import type { Lineage } from './nativeLineage';
import { nativeInventory } from './nativeReturn';
import { esc } from './ui';

// Use only the three marker-only RPP files created by the in-memory exercise.
// Actual user files, even if renamed to match the sample, use the general view.
export async function exampleReview(original: File, sent: File, returned: File, history: Lineage) {
  const files = await Promise.all([original, sent, returned].map(async file => {
    const { rows, guards } = nativeInventory('rpp', new Uint8Array(await file.arrayBuffer()));
    return new Map([...rows, ...(guards ?? [])]);
  }));
  const columns = ['Original', 'Sent', 'Returned'];
  const rows = history.edits.map(({ id, outcome }) => {
    const tempo = id === 'Settings / Tempo and meter';
    const values = files.map(file => {
      if (tempo) return (file.get(id) as { records: number[][] }).records[0][0].toFixed(2) + ' BPM';
      return (file.get(id) as [string, number])[1].toFixed(3) + ' s';
    });
    const name = tempo ? 'Tempo' : (files[1].get(id) as [string, number])[0].replace(/^\[OA \d+\] /, '');
    const state = { reverted: 'Reverted', retained: 'Kept', external: 'New change', diverged: 'Changed again' };
    return `<tr data-edit="${outcome}"><th scope="row">${esc(name)}${tempo ? '' : '<small>' + esc(id) + '</small>'}</th>
      ${values.map((value, i) => `<td><small>${columns[i]}</small>${esc(value)}</td>`).join('')}
      <td>${state[outcome]}</td></tr>`;
  });
  const heading = history.counts.reverted ? 'One cue reverted to its original timing' : 'The tempo changed';
  const guide = history.counts.reverted
    ? 'The marker came back 125 ms later. Inspect the returned copy to decide which timing to use.'
    : 'Only the project tempo changed. The cue times still match.';
  return `<section class="np-example" aria-label="Simulated REAPER comparison">
    <small>REAPER · Simulated return</small><h3>${heading}</h3>
    <p>${guide}</p>
    <table aria-label="Changes across three versions">
      <thead><tr><th scope="col">Cue or setting</th>${columns.map(c => `<th scope="col">${c}</th>`).join('')}<th scope="col">Result</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>
    <small>Times rounded to milliseconds. No external editor ran. Your show is unchanged.</small>
  </section>`;
}
