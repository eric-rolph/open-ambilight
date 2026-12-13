import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importGdtf, validatePersonality } from '../personalities';

const channel = (attribute: string, initial: string, functions: string, offset = '2') =>
  `<DMXChannel Geometry="Head" Offset="${offset}" InitialFunction="Head_${attribute}.${attribute}.${initial}">
    <LogicalChannel Attribute="${attribute}">${functions}</LogicalChannel>
   </DMXChannel>`;
const mode = (channels: string, extra = '', declarations = '') =>
  importGdtf(
    zipSync({
      'description.xml': strToU8(`<GDTF DataVersion="1.2"><FixtureType Manufacturer="Acme" Name="Spot">
  ${declarations}<DMXModes><DMXMode Name="Tour" Geometry="Head"><DMXChannels>
    ${channel('Dimmer', 'Light', '<ChannelFunction Attribute="Dimmer" Name="Light"/>', '1')}
    ${channels}</DMXChannels>${extra}</DMXMode></DMXModes></FixtureType></GDTF>`),
    }),
  )[0];
const shutter = channel(
  'Shutter1',
  'Shutter',
  `
  <ChannelFunction Attribute="Shutter1" Name="Shutter" DMXFrom="0/1" Default="22/1" PhysicalFrom="0" PhysicalTo="1">
    <ChannelSet Name="Closed" DMXFrom="0/1" PhysicalFrom="0" PhysicalTo="0"/>
    <ChannelSet Name="Open" DMXFrom="20/1" PhysicalFrom="1" PhysicalTo="1"/>
  </ChannelFunction>
  <ChannelFunction Attribute="Shutter1Strobe" Name="Strobe" DMXFrom="25/1" Default="0/1"/>
`,
);
const iris = channel(
  'Iris',
  'Iris',
  `
  <ChannelFunction Attribute="Iris" Name="Iris" DMXFrom="0/1" Default="0/1" PhysicalFrom="1" PhysicalTo="0.16">
    <ChannelSet Name="Open" DMXFrom="0/1"/>
    <ChannelSet Name="50%" DMXFrom="100/1"/>
    <ChannelSet Name="Closed" DMXFrom="200/1"/>
  </ChannelFunction>
  <ChannelFunction Attribute="IrisPulseOpen" Name="Pulse" DMXFrom="201/1"/>
  <ChannelFunction Attribute="Iris" Name="Stop" DMXFrom="226/1" PhysicalFrom="0.58" PhysicalTo="0.58"/>
`,
);
const frost = channel(
  'Frost1',
  'Frost',
  `
  <ChannelFunction Attribute="Frost1" Name="Frost" DMXFrom="0/1" Default="0/1" PhysicalFrom="0" PhysicalTo="1">
    <ChannelSet Name="Open" DMXFrom="0/1"/>
    <ChannelSet Name="Full" DMXFrom="255/1"/>
  </ChannelFunction>
`,
);

describe('GDTF static beam controls', () => {
  it('imports only the verified open byte and continuous intervals, stopping before pulses', () => {
    const profile = mode(
      shutter + iris.replace('Offset="2"', 'Offset="3"') + frost.replace('Offset="2"', 'Offset="4"'),
    );
    expect(profile.channels).toEqual([
      { name: 'Dimmer', role: 'dimmer' },
      { name: 'Shutter1', role: 'shutterOpen', value: 22 },
      { name: 'Iris', role: 'iris', range: [0, 200, 1, 0.16] },
      { name: 'Frost1', role: 'frost', range: [0, 255, 0, 1] },
    ]);
    validatePersonality(profile);
  });
  it('follows the initial function even when it is the final one and open is a full-byte endpoint', () => {
    const separate = channel(
      'Shutter1',
      'Open 3',
      `
      <ChannelFunction Attribute="Shutter1" Name="Closed" DMXFrom="0/1" Default="0/1" PhysicalFrom="0" PhysicalTo="0"/>
      <ChannelFunction Attribute="Shutter1Strobe" Name="Random" DMXFrom="2/1"/>
      <ChannelFunction Attribute="Shutter1" Name="Open 3" DMXFrom="252/1" Default="255/1" PhysicalFrom="1" PhysicalTo="1">
        <ChannelSet Name="" DMXFrom="252/1"/><ChannelSet Name="Open" DMXFrom="255/1"/>
      </ChannelFunction>`,
    );
    expect(mode(separate).channels[1]).toMatchObject({ role: 'shutterOpen', value: 255 });
  });
  it('accepts a reversed linear curve only if the neutral endpoint is known', () => {
    const reversed = frost
      .replace('PhysicalFrom="0" PhysicalTo="1"', 'PhysicalFrom="1" PhysicalTo="0"')
      .replace('Default="0/1"', 'Default="255/1"')
      .replace('Name="Open"', 'Name="Max"')
      .replace('Name="Full"', 'Name="Min"');
    expect(mode(reversed).channels[1]).toMatchObject({ role: 'frost', range: [0, 255, 1, 0] });
  });
  it('rejects ambiguous shutters, unverified defaults and active strobe values without discarding other channels', () => {
    for (const invalid of [
      shutter.replace('Default="22/1"', 'Default="25/1"'),
      shutter.replace('Default="22/1"', 'Default="0/1"'),
      shutter.replace('Default="22/1"', 'Default="22/2"'),
      shutter.replace('Default="22/1"', 'Default="278/1"'),
      shutter.replace('Name="Open"', 'Name="Pulse open"'),
      shutter.replace('Name="Open"', 'Name="Open" WheelSlotIndex="1"'),
      shutter.replace('PhysicalFrom="0" PhysicalTo="1"', 'PhysicalFrom="0" PhysicalTo="0"'),
      shutter.replace('PhysicalFrom="1" PhysicalTo="1"', 'PhysicalFrom="0" PhysicalTo="1"'),
      shutter.replace('Name="Closed"', 'Name="Open"'),
      shutter.replace('Head_Shutter1.', 'Other_Shutter1.'),
      shutter.replace('Name="Strobe"', 'Name="Shutter"'),
      shutter.replace('DMXFrom="25/1"', 'DMXFrom="0/1"'),
      shutter.replace('DMXFrom="20/1"', 'DMXFrom="25/1"'),
      shutter.replace('Name="Strobe"', 'Name="Strobe" ModeMaster="Head_Dimmer"'),
      shutter.replace('Offset="2"', 'Offset="2,3"'),
    ]) {
      const channels = mode(invalid).channels;
      expect(channels[0].role).toBe('dimmer');
      expect(channels.slice(1).every((c) => c.role === 'off' && c.value === undefined)).toBe(true);
    }
  });
  it('does not interpret physical units like frequency as a normalized amount', () => {
    const declarations =
      '<AttributeDefinitions><Attributes><Attribute Name="Frost1" PhysicalUnit="Frequency"/></Attributes></AttributeDefinitions>';
    expect(mode(frost, '', declarations).channels[1]).toEqual({ name: 'Frost1', role: 'off' });
    expect(mode(frost, '', declarations.replace('Frequency', 'None')).channels[1].role).toBe('frost');
  });
  it('keeps split and conditional optics off, even with a plausible function name', () => {
    for (const invalid of [
      iris.replace('0.16', '-0.01'),
      iris.replace('0.16', '1'),
      iris.replace('DMXFrom="201/1"', 'DMXFrom="180/1"'),
      iris.replace('DMXFrom="0/1" Default', 'DMXFrom="2/1" Default'),
      frost.replace('PhysicalTo="1"', 'PhysicalTo="20"'),
      frost.replace('Name="Full"', 'Name="Pulse"'),
      frost.replace('Name="Full"', 'Name="Reserved"'),
      frost.replace('Name="Full"', 'Name="Open"'),
      frost.replace('Name="Full"', 'Name="Min"'),
      frost.replace('Name="Full"', 'Name="101%"'),
      frost.replace('Name="Full"', 'Name="Full" WheelSlotIndex="2"'),
      frost.replace('</ChannelFunction>', '<SubChannelSet Name="Angle"/></ChannelFunction>'),
      frost.replace('<LogicalChannel ', '<LogicalChannel Snap="Yes" '),
      frost.replace('Name="Open"', 'Name="Open" PhysicalFrom="0" PhysicalTo="0"'),
      frost.replace('Default="0/1"', 'Default="10/1"'),
      frost.replace('Default="0/1"', 'Default="0/1" DMXProfile="Curve"'),
      frost.replace('Default="0/1"', 'Default="0/1" ModeMaster="Head_Dimmer"'),
      frost + frost.replace('Offset="2"', 'Offset="3"'),
      frost +
        channel(
          'Control1',
          'A',
          '<ChannelFunction Attribute="Control1" Name="A" ModeMaster="Head_Frost1.Frost1.Frost"/>',
          '3',
        ),
    ])
      expect(mode(invalid).channels[1]).toEqual(expect.objectContaining({ role: 'off' }));
    expect(
      mode(
        shutter,
        '<Relations><Relation Master="Head_Dimmer" Follower="Head_Shutter1.Shutter1.Shutter"/></Relations>',
      ).channels[1].role,
    ).toBe('off');
  });
});
