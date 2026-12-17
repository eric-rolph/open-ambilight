// Chapter starts from the 1080p Nightfall master, in seconds.
const chapters = [
  [0, 'Nightfall'],
  [7.73, 'Map the song in Show Director'],
  [15.2, 'Light the first drop'],
  [35.84, 'Edit a cue with the Assistant'],
  [48.96, 'See Red Rocks from row 36'],
  [60.2, 'Pin a shot on the video wall'],
  [67.7, 'Trace a fixture in the patch'],
  [75.2, 'Check a simulated REAPER return'],
  [86.46, 'Breakdown'],
  [92.53, 'Direct the AI and keep the first drop'],
  [108, 'First drop replay'],
  [112.7, 'Build and release'],
  [120.194, 'Keep the picture'],
  [126.134, 'Move eight cabinets'],
  [131.624, 'Fit to the wider wall'],
  [137.144, 'Check image coverage'],
  [141.844, 'Keep the original crops'],
  [149.154, 'Assign one cabinet'],
  [154.184, 'Compare on stage'],
  [159.244, 'Apply and undo'],
  [163.664, 'Finale'],
  [172.688, 'Try Nightfall'],
];
const film = document.getElementById('film');
const start = document.getElementById('start');
const rail = document.getElementById('chapters');
const share = document.getElementById('share');
const elapsed = document.getElementById('elapsed');
const failure = document.getElementById('failure');
const download = document.querySelector('a[download]');
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2,'0');
let active;
let requested = 0;
let timer;

function display(t, follow = false) {
  elapsed.textContent = clock(t) + ' / 3:03';
  let index = 0;
  while (index + 1 < chapters.length && chapters[index + 1][0] <= t + 0.001) index++;
  const row = rail.children[index];
  if (active === row) return;
  active?.removeAttribute('aria-current');
  active = row;
  active.setAttribute('aria-current', 'true');
  // Only advance the chapter rail. Never pull the page away from the film.
  if (follow && !rail.matches(':hover, :focus-within') && rail.scrollHeight > rail.clientHeight) {
    const r = row.getBoundingClientRect(), outer = rail.getBoundingClientRect();
    if (r.bottom > outer.bottom || r.top < outer.top) rail.scrollTop += r.top - outer.top - 45;
  }
}

function onFailure() {
  film.controls = false;
  start.hidden = true;
  failure.hidden = false;
  download.href = failure.querySelector('a').href;
}

async function play(t) {
  if (film.error) return onFailure();
  film.controls = true;
  requested = t;
  display(t, true);
  if (film.readyState >= 1) film.currentTime = t;
  try {
    await film.play();
  } catch (error) {
    if (film.error) onFailure();
    else if (error.name !== 'AbortError') {
      film.controls = false;
      start.hidden = false;
    }
  }
}

for (const [t, title] of chapters) {
  const row = document.createElement('button');
  const time = document.createElement('time');
  time.dateTime = 'PT' + t + 'S';
  time.textContent = clock(t);
  row.append(time, title);
  row.onclick = () => {
    if (film.getBoundingClientRect().bottom < 110) film.scrollIntoView({ block: 'start' });
    play(t);
  };
  rail.append(row);
}
rail.parentElement.hidden = false;
film.addEventListener('error', onFailure);
film.addEventListener('play', () => { start.hidden = true; });
film.addEventListener('loadedmetadata', () => {
  if (requested > 0) film.currentTime = requested;
});
film.addEventListener('timeupdate', () => {
  if (film.readyState >= 1) display(film.currentTime, !film.paused);
});
// Keep native controls in the markup for browsers without JavaScript.
film.controls = false;
start.onclick = () => play(requested);
start.hidden = false;
if (film.error) onFailure();

function readLink() {
  const t = Number(new URLSearchParams(location.hash.slice(1)).get('t'));
  requested = Number.isFinite(t) && t > 0 && t < 182.733 ? t : 0;
  if (film.readyState >= 1) film.currentTime = requested;
  else if (requested) film.preload = 'metadata';
  display(requested, true);
}
readLink();
window.addEventListener('hashchange', readLink);
if (navigator.clipboard?.writeText) {
  share.hidden = false;
  const label = share.querySelector('span');
  share.onclick = async () => {
    const url = new URL(location.href);
    const t = film.readyState >= 1 ? film.currentTime : requested;
    url.hash = t > 0 && !film.ended ? 't=' + t.toFixed(3) : '';
    try {
      await navigator.clipboard.writeText(url.href);
      label.textContent = 'Copied';
      clearTimeout(timer);
      timer = setTimeout(() => { label.textContent = 'Copy link'; }, 1800);
    } catch {
      window.prompt('Copy this link', url.href);
    }
  };
}
