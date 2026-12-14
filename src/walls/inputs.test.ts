import { expect, it } from 'vitest';
import { nextTake, parseSource, validSize } from './inputs';

it('keeps YouTube clips and playlists inside a separate reference player', () => {
  for (const path of ['youtu.be/BFz8562QNUA?t=1', 'www.youtube.com/watch?v=BFz8562QNUA',
    'm.youtube.com/shorts/BFz8562QNUA', 'youtube.com/live/BFz8562QNUA']) {
    expect(parseSource('https://' + path)).toMatchObject({
      type: 'reference', player: 'https://www.youtube-nocookie.com/embed/BFz8562QNUA',
    });
  }
  expect(parseSource('https://youtube.com/playlist?list=PL00000000000000')).toMatchObject({
    type: 'reference', player: 'https://www.youtube-nocookie.com/embed/videoseries?list=PL00000000000000',
  });
  expect(parseSource('https://youtube.com/@example')).toMatchObject({type: 'reference', player: ''});
});

it('distinguishes streams from files and rejects untrusted schemes and inline credentials', () => {
  expect(parseSource('https://example.com/file.m3u8?token=demo').type).toBe('hls');
  expect(parseSource('https://example.com/image.PNG').type).toBe('image');
  expect(parseSource('https://example.com/clip.webm').type).toBe('movie');
  expect(parseSource('https://youtube.com.example.com/file.mp4').type).toBe('movie');
  for (const url of ['javascript:alert(1)', 'file:///music.mp4', 'http://bad.com', 'https://u:p@example.com'])
    expect(() => parseSource(url)).toThrow();
  expect(validSize(3840,2160,4096)).toBe(true);
  expect(validSize(4096,4097,8192)).toBe(false);
});

it('snaps after the current beat or bar with the actual pickup offset', () => {
  expect(nextTake(.2,.2,120,1)).toBeCloseTo(.7);
  expect(nextTake(0,.2,120,4)).toBeCloseTo(.2);
  expect(nextTake(2.199,.2,120,4)).toBeCloseTo(2.2);
});
