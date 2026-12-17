import type { equipmentRequest } from './cadSpareRequest';
import { attributeLabel, type Attribute } from './tracking';
import { slotAddress } from './outputReview';
import { esc } from './escapeHtml';

type Request = ReturnType<typeof equipmentRequest>;
export function crewSheet(title: string, report: Request) {
  const pages = report.requests
    .map(({ receiver: r, source, passages, deckTargetsM }, i) => {
      const widths = deckTargetsM?.some(t => t.diameter !== undefined);
      const { x, height, depth } = r.positionM;
      const rows = passages
        .map((p) => {
          const range = p.firstLabel + (p.first === p.last ? '' : '–' + p.lastLabel);
          const section = p.playback === 'main' ? 'Cue' : 'P' + p.playback + ' · Step';
          return `<tr><td>${esc(section)} ${esc(range)}</td><td>${esc(attributeLabel(p.attribute as Attribute))}${p.protected ? '<small>Protected</small>' : ''}</td>
   <td>${esc(p.detail)}</td><td>${p.selectorChannel === undefined ? '—' : 'U' + slotAddress(r.universe, p.selectorChannel)}</td></tr>`;
        })
        .join('');
      return `<article>
    <header><b>Open Ambilight</b><span>Equipment request ${i + 1} / ${report.requests.length}</span></header>
    <aside>${esc(title)} · ${esc(source.name)}</aside>
    <h1>${esc(r.profile)}</h1>
    <p>${esc(r.mode)} · ${esc(r.name)}</p>
    <div class="data"><div><small>DMX patch</small>U${slotAddress(r.universe, r.start)}–${r.end}</div><div><small>X from left</small>${x} m</div><div><small>Depth from front</small>${depth} m</div><div><small>Height</small>${height} m</div></div>
    ${r.zoomLimitDegPerSecond===undefined?'':`<p>Operator zoom limit ${r.zoomLimitDegPerSecond}°/s for all cues. Verify travel in both directions and settling on the actual unit.</p>`}<h2>Transferred programming</h2>
    <table><thead><tr><th>Passage</th><th>Attribute</th><th>Instruction</th><th>Selector</th></tr></thead>
    <tbody>${rows}</tbody></table>
    ${deckTargetsM?.length ? `<h2>Beam targets · verify on deck</h2>
    <p>Held for the named cue only. Check focus and the transition into the next cue.</p>
    <table><thead><tr><th>Cue</th><th>X from left</th><th>Depth from front</th>${widths ? '<th>Beam Ø</th>' : ''}</tr></thead>
    <tbody>${deckTargetsM.map(t => `<tr><td>${esc(t.cue)}</td><td>${t.x.toFixed(3)} m</td><td>${t.depth.toFixed(3)} m</td>${widths ? '<td>' + (t.diameter === undefined ? 'Follow cue' : t.diameter.toFixed(3) + ' m') + '</td>' : ''}</tr>`).join('')}</tbody></table>` : ''}${deckTargetsM?.filter(t=>t.path).map(t=>`
    <h2>Cue ${esc(t.cue)} · Moving focus</h2>
    <p>Check the sweep between marks. ${t.widths ? 'Check beam diameters at the separate times below.' : 'Width targets apply at cue entry.'}</p>
    <table><thead><tr><th>After GO</th><th>From left</th><th>From front</th></tr></thead>
    <tbody>${t.path!.map(k=>`<tr><td>${k.secondsFromGo.toFixed(3)} s</td><td>${k.x.toFixed(3)} m</td><td>${k.depth.toFixed(3)} m</td></tr>`).join('')}</tbody></table>${t.widths ? `
    <h2>Cue ${esc(t.cue)} · Timed beam diameter</h2>
    ${t.zoomDemand ? `<p>Peak request ${t.zoomDemand.peakDegPerSecond.toFixed(2)}°/s between +${t.zoomDemand.fromSeconds.toFixed(3)} and +${t.zoomDemand.toSeconds.toFixed(3)} s.</p>` : ''}<table><thead><tr><th>After GO</th><th>Beam Ø</th></tr></thead>
    <tbody>${t.widths.map(k => `<tr><td>${k.secondsFromGo.toFixed(3)} s</td><td>${k.diameter.toFixed(3)} m</td></tr>`).join('')}</tbody></table>` : ''}`).join('') ?? ''}
    <footer><b>Planning only · Output muted</b><p>${esc(report.review)}</p></footer>
    <small class="ref">Fixture ID · ${esc(r.id)}</small>
   </article>`;
    })
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>Equipment request · ${esc(title)}</title><style>
 *{box-sizing:border-box}
 body{background:#e6e6ed;color:#191a2d;font:14px/1.45 system-ui,sans-serif;margin:0;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
 article{max-width:850px;margin:0 auto 14px;padding:34px 40px;background:white;break-before:page}
 article:first-child{break-before:auto}
 header,.data{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px}
 header{font-size:15px;border-bottom:2px solid #202139;padding-bottom:13px}
 header span,aside,th,small{font-size:12px;font-weight:650;color:#535469}
 aside{margin:26px 0 3px;font-size:14px;color:#5949a1}
 h1{font-size:34px;letter-spacing:-1px;margin:0;line-height:1.2}
 h2{font-size:19px;margin:24px 0 8px}
 p{margin:5px 0}
 .data{border:1px solid #b6c9c9;border-left:5px solid #20736e;padding:12px 17px;margin-top:20px;font-weight:650;font-size:18px;color:#155e5a}
 small{display:block}
 table{width:100%;font-size:13px;border-collapse:collapse}
 th,td{text-align:left;border-bottom:1px solid #d3d3dd;padding:9px 6px 9px 0;vertical-align:top}
 th:nth-child(1),th:nth-child(2){width:19%}
 th:last-child{width:13%}
 tbody tr,footer,.data{break-inside:avoid}
 footer{margin-top:20px;font-size:13px}
 footer b{color:#8d4b15}
 .ref{font-size:11px;margin-top:18px;font-weight:400}
 @media(max-width:570px){article{padding:16px}.data>div{width:45%}th,td{font-size:11px}}
 @media print{article{padding:0;margin:0;max-width:none}body{background:white} @page{margin:15mm}}
 </style></head><body>${pages}</body></html>`;
}
