import type { Element } from '@xmldom/xmldom';
import type { Personality } from './personalities';

const attr = (el: Element, key: string) => el.getAttribute(key)?.trim() ?? '';
const children = (el: Element, tag: string) => Array.from(el.children).filter((n) => n.localName === tag);
const only = (el: Element, tag: string) => {
  const list = children(el, tag);
  return list.length === 1 ? list[0] : undefined;
};
const simple = (fn: Element) => !['DMXProfile', 'Filter', 'ColorSpace', 'Gamut'].some((k) => attr(fn, k));
const unit = (fn: Element) =>
  /^0(?:\.0+)?$/.test(attr(fn, 'PhysicalFrom')) && /^1(?:\.0+)?$/.test(attr(fn, 'PhysicalTo'));

// Insist on one independent byte or an explicit coarse/fine pair.
function width(ch: Element) {
  const offsets = attr(ch, 'Offset');
  return /^\d+$/.test(offsets) ? 1 : /^\d+,\d+$/.test(offsets) ? 2 : 0;
}

/** Resolve only a virtual color wheel parked at its explicitly open zero slot.
 * All RGB or RGBW 8- or 16-bit additive channels must have an exhaustive, disjoint pair
 * of functions. Never infer the default from the name of a fixture or mode. */
export function additiveAtZero(fixture: Element, mode: Element, channels: Element[]) {
  if (children(mode, 'Relations').some((r) => r.children.length)) return;
  const candidates = new Map<string, Element>();
  for (const ch of channels) {
    for (const l of children(ch, 'LogicalChannel')) {
      const key = attr(l, 'Attribute');
      if (!/^(?:Color1|Dimmer|ColorAdd_[RGBW])$/.test(key)) continue;
      if (candidates.has(key) || !only(ch, 'LogicalChannel') || !attr(ch, 'Geometry') ||
          attr(l, 'Snap') !== 'No' || (key !== 'Dimmer' && attr(l, 'Master') !== 'None')) return;
      candidates.set(key, ch);
    }
  }
  const colors = ['Red', 'Green', 'Blue'];
  if (candidates.has('ColorAdd_W')) colors.push('White');
  if (candidates.size !== colors.length + 2) return;
  // The wheel may be on a head while the emitters share its child beam.
  // Each active and inactive function below must name this exact wheel.
  const emitterGeometry = attr(candidates.get('ColorAdd_R')!, 'Geometry');
  if (colors.some(color => attr(candidates.get('ColorAdd_' + color[0])!, 'Geometry') !== emitterGeometry)) return;
  const dimmer = candidates.get('Dimmer')!;
  const intensity = only(only(dimmer, 'LogicalChannel')!, 'ChannelFunction');
  if (!intensity || attr(intensity, 'Attribute') !== 'Dimmer' || !simple(intensity) || !unit(intensity) ||
      attr(intensity, 'ModeMaster') || !width(dimmer) || attr(intensity, 'DMXFrom') !== '0/' + width(dimmer)) return;

  const wheel = candidates.get('Color1')!;
  const key = attr(wheel, 'Geometry') + '_Color1';
  const fn = only(only(wheel, 'LogicalChannel')!, 'ChannelFunction');
  if (!fn || key.includes('.') || !attr(fn, 'Name') || attr(fn, 'Name').includes('.') || !/^\d+$/.test(attr(wheel, 'Offset')) ||
      attr(wheel, 'InitialFunction') !== key + '.Color1.' + attr(fn, 'Name') ||
      attr(fn, 'Attribute') !== 'Color1' || attr(fn, 'Default') !== '0/1' ||
      attr(fn, 'DMXFrom') !== '0/1' || ['ModeMaster', 'ModeFrom', 'ModeTo'].some(k => attr(fn, k)) ||
      !simple(fn) || !attr(fn, 'Wheel') || (wheel.hasAttribute('Default') && attr(wheel, 'Default') !== '0/1')) return;
  const sets = children(fn, 'ChannelSet');
  if (sets.length < 2 || attr(sets[0], 'DMXFrom') !== '0/1' || attr(sets[1], 'DMXFrom') !== '1/1' ||
      attr(sets[0], 'WheelSlotIndex') !== '1' || !/^no function$/i.test(attr(sets[0], 'Name')) ||
      sets.slice(1).some((s,i) => {
        const value = attr(s, 'DMXFrom');
        return !/^[1-9]\d{0,2}\/1$/.test(value) || parseInt(value) > 255 ||
          parseInt(value) <= parseInt(attr(sets[i],'DMXFrom'));
      })) return;
  const wheels = children(fixture, 'Wheels').flatMap((list) => children(list, 'Wheel'))
    .filter((w) => attr(w, 'Name') === attr(fn, 'Wheel'));
  if (wheels.length !== 1 || !/^open$/i.test(children(wheels[0], 'Slot')[0]?.getAttribute('Name') ?? '')) return;

  const emitters = new Set<Element>();
  const references = [key, attr(wheel, 'InitialFunction')];
  for (const color of colors) {
    const attribute = 'ColorAdd_' + color[0];
    const ch = candidates.get(attribute)!;
    const pair = children(only(ch, 'LogicalChannel')!, 'ChannelFunction');
    if (pair.length !== 2 || !width(ch) ||
        pair.some((f) => !references.includes(attr(f, 'ModeMaster')) || attr(f, 'DMXFrom') !== '0/' + width(ch) ||
          !unit(f) || !simple(f) || attr(f, 'Wheel'))) return;
    const [on, off] = pair;
    if (attr(on, 'Attribute') !== attribute || attr(on, 'Emitter') !== color ||
        attr(on, 'ModeFrom') !== '0/1' || attr(on, 'ModeTo') !== '0/1' ||
        attr(off, 'Attribute') !== 'NoFeature' || attr(off, 'Emitter') || off.children.length ||
        attr(off, 'ModeFrom') !== '1/1' || attr(off, 'ModeTo') !== '255/1') return;
    if (Array.from(on.children).some((set) => set.localName !== 'ChannelSet' ||
        set.hasAttribute('PhysicalFrom') || set.hasAttribute('PhysicalTo') || !simple(set))) return;
    emitters.add(ch);
  }
  return { wheel, emitters };
}

/** The reviewed direct-mixing channels are usable only while the corresponding
 * virtual wheel is parked. A console may select some other mode on input. */
export function directMixWheel(mode: Personality) {
  const declared = mode.fidelity?.channels;
  if (!declared) return;
  const emitters = declared.filter((ch) =>
    /^ColorAdd_[RGBW]$/.test(ch.attribute) && ch.functions.length === 2 &&
    ch.functions[0].modeMaster && ch.functions[1].attribute === 'NoFeature' &&
    mode.channels[ch.offsets[0] - 1]?.role !== 'off',
  );
  if (!emitters.length) return;
  const master = emitters[0].functions[0].modeMaster!.split('.')[0];
  const wheels = declared.filter((ch) => ch.attribute === 'Color1' && ch.geometry + '_Color1' === master);
  const wheel = wheels[0];
  if (wheels.length !== 1 || wheel.offsets.length !== 1 || mode.channels[wheel.offsets[0] - 1]?.role !== 'off' ||
      emitters.some((ch) => ch.functions.some((fn) => !fn.modeMaster ||
        (fn.modeMaster !== master && fn.modeMaster !== wheel.initialFunction))))
    throw Error('Direct RGBW mixing requires the virtual color wheel to stay Off at zero.');
  return wheel.offsets[0] - 1;
}
