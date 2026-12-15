import { expect, it } from 'vitest';
import { cameraFor } from '../gpu/camera';
import { houseInstances } from '../gpu/spectators';
import { nightfallAtRedRocks, nightfallRecordingShow } from '../nightfallRecording';
import { demoTrack } from '../../walls/demo';
import { rockRoom } from '../rockPlots';
import { bowlPoint, endSeat, houseFromQuery, housePoint, seatAt, seatInRow, seatValid } from '../redBowl';

it('uses the five published seat anchors and skips the centre of rows 8 through 15', () => {
  expect([1,24,50,69,70].map(endSeat)).toEqual([86,125,153,89,24]);
  expect(bowlPoint(70,.5).rise).toBeCloseTo(30.48);
  for(let row=1;row<=70;row++) {
    const middle=Math.round(endSeat(row)/2);
    expect(seatValid(row,middle)).toBe(row<8||row>15);
    if (row>=8 && row<=15) {
      const a=seatInRow(row,middle,-1),b=seatInRow(row,middle,1);
      expect(a).toBeLessThan(middle);
      expect(b).toBeGreaterThan(middle);
      expect(seatInRow(row,a+1,1)).toEqual(b);
      expect(seatInRow(row,b-1,-1)).toEqual(a);
    }
  }
});

it('projects the stage target and picks the correct lighting plane from every modeled seat', () => {
  const seats = houseInstances();
  let count = 0;
  for (let row=1;row<=70;row++) {
    let prev=Infinity;
    for (let seat=1;seat<=endSeat(row);seat++) {
      if(!seatValid(row,seat)) continue;
      const house = {...seatAt(row),seat};
      const {x,rise,z}=housePoint(house);
      const c=cameraFor(rockRoom,{house,yaw:0,elevation:0,zoom:1},960,540);
      const pt=c.project(.5,.66,.42);
      const hit=c.onDepth(pt.x,pt.y,.42);
      if (Math.abs(pt.x-480)>1e-6 || Math.abs(pt.y-540*.484)>1e-6 ||
          !hit || Math.abs(hit.x-.5)>1e-6 || Math.abs(hit.y-.66)>1e-6 ||
          !(x<prev && z<0) || Math.abs(x-seats[count*6])>1e-4 ||
          Math.abs(z-seats[count*6+2])>1e-4 || Math.abs(rise-1.16+seats[count*6+1])>1e-4)
        throw Error(`Inconsistent audience origin at ${row}/${seat}`);
      count++;
      prev=x;
    }
  }
  expect(count).toBe(8765);
  expect(seats.length).toBe(count*6);
});

it('keeps eye position fixed for framing and preserves the default when no seat is requested', () => {
  expect(houseFromQuery(new URLSearchParams('show=nightfall'))).toBeUndefined();
  const house=houseFromQuery(new URLSearchParams('row=100&seat=500&crowd=seated&eye=standing&lens=fit'))!;
  expect(house).toMatchObject({row:70,seat:24,crowd:'seated',standing:true,fit:true});
  const pose = {house,yaw:0,elevation:0,zoom:1};
  const a=cameraFor(rockRoom,pose,950,610);
  const b=cameraFor(rockRoom,{...pose,house:{...house,fit:false}},950,610);
  expect(a.eye).toEqual(b.eye);
  expect(a.focal).toBeGreaterThan(b.focal);
  const c=cameraFor(rockRoom,{...pose,house:{...house,standing:false}},950,610);
  expect(c.eye[1]-a.eye[1]).toBeCloseTo(.5);
});

it('preserves the full Nightfall score, original patch and wall on the editable plot', () => {
  const s=nightfallAtRedRocks(), base=nightfallRecordingShow();
  expect(s.fixtures).toEqual(base.fixtures);
  expect(s.cues).toEqual(base.cues);
  expect(s.effects).toEqual(base.effects);
  expect(demoTrack(s)).toBe('recording');
  expect(s.set!.flatMap(p=>p.hung??[]).sort()).toEqual(s.fixtures.map(f=>f.id).sort());
  expect(base.set).toBeUndefined();
});
