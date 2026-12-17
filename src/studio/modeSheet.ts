import type { Patch } from './patch';
import type { ModeGroup, ModeReview, ModeSummary } from './modeReview';
import type { ModeReading, ModeRehearsal } from './modeRehearsal';
import { clock, esc } from './ui';

const num = (n:number) => n.toLocaleString();
const messages = (xs:string[]) => xs.length ? '<ul>'+xs.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>' : '';
const table = (head:string[], rows:string[][]) => '<div class="md-table"><table><thead><tr>'+
  head.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(xs=>'<tr>'+xs.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';

// Project even a blocked choice at its original addresses. No packing. The
// selected fixture can start mid-universe and a generic strip can span several.
export function patchSheet(patch:Patch, changed:number[], review:ModeReview, focus:number) {
  const row = patch.rows[focus-1], goal = review.target;
  if (!row || !goal) return '';
  const u = row.fixture.dmxUniverse;
  const replace = new Set(changed);
  function track(after:boolean) {
    const slots = new Uint8Array(512);
    function mark(channel:number, width:number, selected:boolean) {
      for (let n=Math.max(channel-1,0); n<Math.min(channel-1+width,512); n++)
        slots[n] = slots[n] ? 3 : selected ? 2 : 1;
    }
    patch.rows.forEach((r,i) => {
      const selected = replace.has(i+1) || i+1===focus;
      if (after && replace.has(i+1)) {
        if (r.fixture.dmxUniverse===u) mark(r.fixture.dmxChannel,goal!.channels,true);
      } else for (const s of r.spans) {
        if (s.universe===u) mark(s.channel,s.count*r.channels/(r.fixture.personality ? 1 : r.fixture.ledCount),selected);
      }
    });
    const parts:string[] = [];
    let free=0, overlaps=0;
    for (let i=0; i<512;) {
      let j=i+1;
      while (j<512 && slots[j]===slots[i]) j++;
      if (!slots[i]) free+=j-i;
      else {
        if (slots[i]===3) overlaps+=j-i;
        parts.push('<rect class="s'+slots[i]+'" x="'+i+'" width="'+(j-i)+'" height="12"><title>'+
          (i+1)+'–'+j+' · '+['','Other fixture','Selection','Conflict'][slots[i]]+'</title></rect>');
      }
      i=j;
    }
    return '<div class="md-track"><span>'+(after?'Proposed':'Current')+'</span>'+
      '<svg viewBox="0 0 512 12" preserveAspectRatio="none" aria-hidden="true">'+parts.join('')+'</svg>'+
      (overlaps?'<b class="md-bad">'+overlaps+' overlap</b>':'<span>'+free+' free</span>')+'</div>';
  }
  const diff=review.afterChannels===null ? null : review.afterChannels-review.beforeChannels;
  return '<div class="md-map"><div><strong>Universe '+u+' · 512 slots</strong><span>Selection &nbsp; '+
    num(review.beforeChannels)+' → '+(review.afterChannels===null?'—':num(review.afterChannels))+
    (diff ? ' ('+(diff>0?'+':'')+num(diff)+')':'')+'</span></div>'+
    track(false)+track(true)+'<small>Fixture '+focus+' starts at '+u+'.'+String(row.fixture.dmxChannel).padStart(3,'0')+
    ' · '+review.changed+' of '+review.selected+' change'+(review.conflicts?' · '+review.conflicts+' patch conflicts':'')+'</small></div>';
}

function modeFeatures(p:ModeSummary) {
  const range = [p.pan,p.tilt].map(x=>x===null?'—':x+'°').join(' / ');
  const wheels = Object.entries(p.detents).map(([key,n])=>key+' × '+n).join(', ');
  return [p.label+(p.legacy?' · older map':''),num(p.channels)+' / '+num(p.cells),p.color,
    range,p.zoom?.join('–') ? p.zoom.join('–')+'°' : '—',wheels||'—',p.fine.join(', ')||'—',p.controls.join(', ')||'—'];
}
function features(g:ModeGroup, target:ModeSummary) {
  const from=modeFeatures(g.source), to=modeFeatures(target);
  const compare=table(['Capability','Current','Proposed'],
    ['Profile','Channels / cells','Color','Pan / tilt','Zoom','Wheel slots','Fine controls','Mapped controls'].map((key,i)=>
      [key,esc(from[i]),from[i]===to[i]?esc(to[i]):'<strong>'+esc(to[i])+'</strong>']));
  const changes = ([['Removed',g.lost],['Lower precision',g.fineLost],['Lost wheel slots',g.detentsLost],
    ['Added',g.gained],['Higher precision',g.fineGained],['New wheel slots',g.detentsGained]] as const)
    .map(([label,items],i)=>items.length?'<p><b class="'+(i<3?'md-warn':'md-good')+'">'+label+'</b> · '+esc(items.join(', '))+'</p>':'');
  return changes.join('')+compare;
}
export function capabilities(r:ModeReview,index:number) {
  const group=r.groups[index];
  const warnings=r.groups.length===1 && !r.omittedGroups ? r.warnings.filter(w=>!w.startsWith('Reduced resolution · ')) : r.warnings;
  const select=r.groups.length>1?'<select aria-label="Source fixture mode" id="md-group">'+r.groups.map((g,i)=>
    '<option value="'+i+'" '+(index===i?'selected':'')+'>'+g.count+' × '+esc(g.source.label)+'</option>').join('')+'</select>':'';
  const notes = r.rows.flatMap(f => [...f.issues,...f.calibration].map(s=>'Fixture '+f.fixture+' · '+s));
  return select+(r.omittedGroups?'<p>'+r.omittedGroups+' additional mode groups. Narrow the selection to inspect them.</p>':'')+
    messages([...new Set([...notes.slice(0,3),...warnings])])+(group&&r.target?features(group,group.source.key===r.target.key?group.source:r.target):'')+
    '<h3>Fixture addresses</h3>'+table(['Fixture','Current','Proposed','Review'],r.rows.map(f=>
      [f.fixture+' · '+esc(f.name),esc(f.before),esc(f.after??'—'),
        (f.neighbors.length?'Overlaps '+f.neighbors.join(', ')+(f.omittedNeighbors?' and '+f.omittedNeighbors+' more':'')+' ':'')+
        (messages([...f.issues,...f.calibration]) || (f.changed?r.status==='ready'?'Mute on apply':'No change':f.beforeMuted?'Keep muted':'Keep'))]))+
    (r.omittedRows?'<p>'+r.omittedRows+' more fixtures. Narrow the selection for details.</p>':'');
}
export function programming(r:ModeReview) {
  const p=r.program, c=p.coverage;
  const spans=c.total?'<h3>Wheel tracking</h3><p>'+c.total+' stored positions · '+c.inherited+
    ' inherited cue or step values · '+c.translated+' translated. Showing '+c.spans.length+
    ' positions, protected first. A release ends the previous range.</p>'+
    table(['Source','Owner','Position','Proposed'],c.spans.map(x=>[
      (x.playback===undefined?'Cue ':'Playback '+x.playback+' · step ')+x.first+(x.first===x.last?'':'–'+x.last)+
        '<br>Fixture '+x.fixture+' · '+esc(x.wheel),
      esc(x.owner)+(x.protected?' · protected':''),esc(x.value),esc(x.after??'—')])):'';

  return '<p>References to the selection across the show. Inherited values can affect later cues.</p>'+
    '<dl>'+Object.entries({'Cues':p.cues,'Tracked moves':p.moves,'Protected':p.protected,'Wheels':p.wheels,
    'Playbacks':p.playbacks,'Steps':p.steps,'Take events':p.takeEvents,'Layers':p.layers,
    'Recipes':p.recipes,'Marks':p.marks,'Focus':p.focus,'Assertions':p.asserts,'Groups':p.groups,
    'Presets':p.presets,'Parts':p.parts,'Timings':p.timings,'Pixel edits':p.pixels})
    .map(([k,n])=>'<div><dt>'+k+'</dt><dd>'+num(n)+'</dd></div>').join('')+'</dl>'+
    spans+(p.examples.length?'<h3>Examples</h3>'+messages(p.examples):'')+
    (p.settings.length?'<h3>Retained home settings</h3>'+messages(p.settings):'');
}
function reading(r?:ModeReading) {
  if (!r) return '—';
  return (r.detent?'<b>'+esc(r.detent.label)+' · '+esc(r.detent.token)+'</b>':'')+
    r.bytes.map(b=>'<div title="'+esc(b.name)+'">'+b.universe+'.'+String(b.channel).padStart(3,'0')+
      ' <small>'+esc(b.part)+'</small> <b>'+b.value+'</b></div>').join('')+
    (r.state==='mapped'?'':'<small>'+esc(r.state)+'</small>');
}
export function rehearsal(s:ModeRehearsal) {
  return '<p>Cue '+s.cue+' · '+clock(s.time,true)+' · '+s.history.frames+' frames at '+s.history.rate+' Hz · '+
    esc(s.audio)+' · '+s.active+' active / '+s.muted+' muted in rehearsal</p>'+
    '<p>Across the selection, '+num(s.changed)+' of '+num(s.controls)+' controls differ · '+num(s.reduced)+
    ' reduced · '+num(s.missingDrives)+' missing · '+num(s.translated)+' translated</p>'+
    '<div class="md-pages"><span>'+s.start+'–'+(s.start+s.rows.length-1)+' of '+num(s.total)+'</span>'+
    '<button id="md-prev" '+(s.start===1?'disabled':'')+'>Previous</button>'+
    '<button id="md-next" '+(s.nextStart===null?'disabled':'')+'>Next</button></div>'+
    table(['Fixture / control','Current DMX','Proposed DMX','Change'],s.rows.map(row=>[
      row.fixture+' · '+esc(row.control)+(row.cell==null?'':' · cell '+row.cell),
      reading(row.before),reading(row.after),'<span class="'+(['reduced','missing'].includes(row.change)?'md-warn':'')+'">'+esc(row.change)+'</span>']))+
    messages(s.notes);
}
