// Self-contained Max 9 patch for the adjacent Studio marker file. All paths
// are fixed. Cue text arrives through route and terminates at the display.
export function maxCueMonitor(count: number) {
  const boxes: { box: Record<string, unknown> }[] = [],
    lines: { patchline: { source: [string, number]; destination: [string, number]; order?: number } }[] = [];
  const paper = [0.95, 0.96, 1, 1],
    dim = [0.71, 0.74, 0.83, 1],
    teal = [0.42, 0.88, 0.82, 1],
    lilac = [0.76, 0.68, 1, 1];
  type Rect = [number, number, number, number];
  function box(
    id: string,
    maxclass: string,
    text: string,
    ins: number,
    outlettype: string[],
    rect: Rect,
    face?: Rect,
    attrs = {},
  ) {
    boxes.push({
      box: {
        id,
        maxclass,
        numinlets: ins,
        numoutlets: outlettype.length,
        outlettype,
        patching_rect: rect,
        ...(face ? { presentation: 1, presentation_rect: face } : {}),
        text,
        ...attrs,
      },
    });
  }
  const wire = (a: string, b: string, out = 0, input = 0, order?: number) =>
    lines.push({ patchline: { source: [a, out], destination: [b, input], order } });
  function label(id: string, text: string, rect: Rect, size = 13, textcolor = dim) {
    box(id, 'comment', text, 1, [], [rect[0], rect[1] + 480, rect[2], rect[3]], rect, {
      fontsize: size,
      textcolor,
    });
  }
  label('title', 'Open Ambilight    /    MIDI cue monitor', [18, 12, 510, 34], 21, paper);
  label('intro', 'Keep cues.mid beside this patch. Click a speed to check the markers.', [19, 51, 540, 24]);
  const buttons = ['start 1024', 'start 16384', 'stop'];
  for (let i = 0; i < buttons.length; i++) {
    box('b' + i, 'message', buttons[i], 2, [''], [24 + 128 * i, 20, 109, 24], [22 + 150 * i, 91, 130, 31], {
      fontsize: 16,
      textcolor: paper,
      bgcolor: [0.22, 0.21, 0.34, 1],
    });
    label('l' + i, ['Real time', '16× check', 'Stop'][i], [20 + 150 * i, 123, 140, 22], 12);
    if (i < 2) wire('b' + i, 'zero', 0, 0, 0);
    wire('b' + i, 'reader', 0, 0, i < 2 ? 1 : undefined);
  }

  box('zero', 'message', '0', 2, [''], [124, 60, 40, 24]);

  box('reader', 'newobj', 'seq cues.mid', 1, ['int', 'bang', ''], [25, 108, 110, 23]);
  box('meta', 'newobj', 'route meta', 1, ['', ''], [110, 155, 99, 23]);
  box('events', 'newobj', 'route marker cuepoint', 1, ['', '', ''], [110, 195, 165, 23]);
  box('event', 'newobj', 't b s', 1, ['bang', 'symbol'], [110, 231, 84, 23]);
  wire('reader', 'meta', 2);
  wire('meta', 'events');
  wire('events', 'event');
  wire('events', 'event', 1);
  box('tally', 'newobj', 'i 0', 2, ['int'], [30, 276, 56, 24]);
  box('plus', 'newobj', '+ 1', 2, ['int'], [30, 315, 52, 22]);
  wire('event', 'tally');
  wire('zero', 'tally', 0, 1);
  wire('tally', 'plus');
  wire('plus', 'tally', 0, 1);
  box('setcount', 'newobj', 'prepend set', 1, [''], [30, 361, 88, 23]);
  box('setlabel', 'newobj', 'prepend set', 1, [''], [173, 275, 102, 23]);
  wire('zero', 'setcount');
  wire('plus', 'setcount');
  wire('event', 'setlabel', 1);
  label('received', 'Received  /  ' + count, [19, 164, 129, 21], 13, teal);
  label('last', 'Latest marker', [157, 164, 360, 21], 13, lilac);
  box('count', 'comment', '0', 1, [], [30, 399, 80, 28], [20, 193, 115, 34], {
    textcolor: teal,
    fontsize: 19,
    bgcolor: [0.1, 0.12, 0.17, 1],
  });
  box('display', 'comment', 'Waiting for a cue', 1, [], [175, 321, 315, 43], [158, 193, 380, 59], {
    fontsize: 16,
    textcolor: paper,
    bgcolor: [0.1, 0.12, 0.17, 1],
  });
  wire('setcount', 'count');
  wire('setlabel', 'display');
  label(
    'note',
    'Offline rehearsal    ·    No MIDI output, audio or device connections',
    [19, 270, 533, 22],
    12,
  );
  const ids = new Map(boxes.map(({ box }, i) => [box.id, 'obj-' + (i + 1)]));
  for (const { box } of boxes) box.id = ids.get(box.id);
  for (const { patchline } of lines) {
    patchline.source[0] = ids.get(patchline.source[0])!;
    patchline.destination[0] = ids.get(patchline.destination[0])!;
  }
  return JSON.stringify(
    {
      patcher: {
        fileversion: 1,
        appversion: { major: 9, minor: 0, revision: 8, architecture: 'x64', modernui: 1 },
        classnamespace: 'box',
        rect: [90, 100, 575, 330],
        openinpresentation: 1,
        default_fontsize: 12,
        default_fontname: 'Arial',
        bgcolor: [0.09, 0.105, 0.15, 1],
        autosave: 0,
        boxes,
        lines,
      },
    },
    null,
    2,
  );
}
