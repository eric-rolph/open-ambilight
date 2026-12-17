import { it, expect } from 'vitest';
import { compareLooks, selectLook } from '../compareLooks';
import type { ColorChange } from '../screenColor';

function sample(time:number, values:Partial<ColorChange>={}) {
  const color:ColorChange = { direction:'cooler', warmthPoints:-34, confidence:'high',
    colorfulnessDirection:'richer', colorfulnessPoints:11, colorfulnessConfidence:'medium',
    reason:'', ...values };
  return {time,delta:{color,lumaPoints:-5.3}};
}

it('maps measured artistic intents independently of candidate order',()=>{
  const a=sample(1), b=sample(2);
  expect(compareLooks([a,b,a])).toMatchObject({distinctTimes:2,warmer:'left', cooler:'right',
    richer:'right',softer:'left',keepOriginal:'neither',maxLumaShift:5.3});
  expect(compareLooks([sample(1,{direction:'warmer',colorfulnessDirection:'softer'})]))
    .toMatchObject({warmer:'right',cooler:'left',richer:'left',softer:'right'});
});

it('declines mixed, uncertain and empty evidence without dropping an independent metric',()=>{
  for(const changes of [{direction:'warmer'},{direction:'similar'},{direction:'uncertain'},{confidence:'low'}] as const)
    expect(compareLooks([sample(1),sample(1),sample(2,changes)]))
      .toMatchObject({warmer:null,cooler:null,richer:'right'});
  expect(compareLooks([sample(1,{colorfulnessConfidence:'none'})]))
    .toMatchObject({richer:null,softer:null,cooler:'right'});
  expect(compareLooks([])).toMatchObject({warmer:null,richer:null});
});

it('translates artistic intent to a version, preserving the right to decline both',()=>{
  const guide=compareLooks([sample(1),sample(2)]), pair={left:'source',right:'proposal'};
  expect(selectLook(guide,pair,'cooler').version).toBe('proposal');
  expect(selectLook(guide,pair,'warmer').version).toBe('source');
  expect(selectLook(guide,pair,'richer',5.3).version).toBe('proposal');
  expect(selectLook(guide,pair,'cooler',5).version).toBeNull();
  expect(selectLook(guide,pair,'keepOriginal').version).toBeNull();
  expect(selectLook({...guide,warmer:null},pair,'warmer').version).toBeNull();
});

it('withholds suggestions that contradict a supplied English brief without echoing the text',()=>{
  const guide=compareLooks([sample(1)]), pair={left:'A',right:'B'};
  const suggest=(text:string)=>selectLook(guide,pair,'warmer',10,text);
  for(const brief of ['Keep the original. Do not apply either proposal.', 'No change.', 'Retain this take.',
    'Do not make it warmer', 'Don’t use warm colors', 'Use icy blue', 'Warmer or cooler?',
    'Choose neither', 'Keep the warmer proposal on hold', 'Something interesting']) {
    const result=suggest(brief);
    expect(result.version).toBeNull();
    expect(JSON.stringify(result)).not.toContain(brief);
  }
  expect(suggest('Try the warmer treatment').version).toBe('A');
  expect(selectLook(guide,pair,'cooler',10,'Try the colder one.').version).toBe('B');
  expect(selectLook(guide,pair,'richer',10,'More colourful please.').version).toBe('B');
});
