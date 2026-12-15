// A viewing study, never a ticket inventory. End numbers follow the public
// venue map at 1, 24, 50, 69, 70. Intermediate runs are estimates from the
// archived seating plan. See docs/venue-studies.md for assumptions.
const stops = [
  [1,86],[2,88],[7,98],[10,104],[15,111],[18,115],[24,125],[30,133],[36,141],[42,148],
  [46,151],[50,153],[53,153],[56,152],[59,149],[61,145],[63,138],[65,128],[67,113],[68,102],[69,89],[70,24],
];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, Number.isFinite(v) ? v : a));
function span(row: number) {
  for (let i=1; i<stops.length; i++) {
    const [end,n] = stops[i], [start,m] = stops[i-1];
    if (row <= end) return m+(n-m)*(row-start)/(end-start);
  }
  return 24;
}
export const endSeat = (row: number) => Math.round(span(clamp(row,1,70)));
export const mixRows = (row: number) => row >= 8 && row <= 15;
const gap = 6.7;
const radius = (row: number) => 47 + (row-1)*1.22;
function length(row: number) {
  // The upper accessible promenade has more clearance per seat. Keep the
  // supporting terrace continuous with the back row.
  return .44*span(clamp(row,1,69));
}
export function bowlSegments(row: number): [number,number][] {
  if (!mixRows(row)) return [[0,1]];
  const half = Math.asin(gap*.5/radius(row))*radius(row)/length(row);
  return [[0,.5-half],[.5+half,1]];
}
// x increases toward audience right (Ship Rock), -z runs away from the stage.
// The 100 ft rise is documented. The individual risers and arc radii are fits.
export function bowlPoint(row: number, u: number) {
  const r = radius(row), a = (u-.5)*length(row)/r;
  return {
    x:r*Math.sin(a), z:-6.5-(row-1)*1.22+r*(1-Math.cos(a)),
    rise:-1.1+(row-1)*(30.48+1.1)/69,
  };
}
export type HouseView = {
  row: number; seat: number; view:'seat'|'mix'|'bowl'; standing:boolean; fit:boolean;
  crowd?: 'empty'|'seated'|'standing';
  offset?: {yaw:number; elevation:number; zoom:number};
};
export function seatU(row: number, seat: number) {
  return 1-(seat-.5)/endSeat(row);
}
export function seatValid(row: number, seat: number) {
  if (!Number.isInteger(row) || row<1 || row>70 || !Number.isInteger(seat) || seat<1 || seat>endSeat(row)) return false;
  const u = seatU(row,seat);
  return bowlSegments(row).some(([lo,hi]) => lo <= u && u <= hi);
}
export function seatInRow(row: number, wanted: number, direction = 0) {
  const max = endSeat(row);
  let seat = clamp(Math.round(wanted),1,max);
  if (!seatValid(row,seat)) {
    const step = direction || (seat > max/2 ? 1 : -1);
    while (seat > 1 && seat < max && !seatValid(row,seat)) seat += step;
  }
  return seat;
}
export function seatAt(row: number, u = .5): HouseView {
  row = Math.round(clamp(row,1,70));
  return { row,seat:seatInRow(row,(1-u)*endSeat(row)+.5),view:'seat',standing:false,fit:false };
}
export function housePoint(v: HouseView) {
  if (v.view === 'bowl') return {x:0,z:-117,rise:106};
  const mix = v.view === 'mix';
  const p = mix ? bowlPoint(11.5,.5) : bowlPoint(v.row,seatU(v.row,v.seat));
  return {...p, rise:p.rise + (v.standing ? 1.66 : 1.16)};
}
export function houseLabel(v: HouseView) {
  return v.view === 'mix' ? 'Mix position' : v.view === 'bowl' ? 'Full bowl' : `Row ${v.row} · Seat ${v.seat}`;
}
export function houseFromQuery(q: URLSearchParams): HouseView | undefined {
  const view = q.get('house');
  if (!q.has('row') && view !== 'mix' && view !== 'bowl' && q.get('panel') !== 'seats') return;
  const row = Number(q.get('row'));
  const v = seatAt(row > 0 ? row : 32);
  if (q.has('seat')) v.seat = seatInRow(v.row,Number(q.get('seat')));
  if (view === 'mix' || view === 'bowl') v.view = view;
  v.standing = q.get('eye') === 'standing';
  v.fit = q.get('lens') === 'fit';
  const crowd=q.get('crowd');
  if(crowd==='seated' || crowd==='standing') v.crowd=crowd;
  if (q.has('yaw') || q.has('pitch') || q.has('zoom')) v.offset={
    yaw:clamp(Number(q.get('yaw'))||0,-75,75),
    elevation:clamp(Number(q.get('pitch'))||0,-10,65),
    zoom:clamp(Number(q.get('zoom'))||1,.4,2.8),
  };
  return v;
}
