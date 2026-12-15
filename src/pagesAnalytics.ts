// Offline rehearsals, local operator stations and standalone packages must
// start without third-party requests. Only the hosted demo uses this beacon.
if (location.origin === 'https://eric-rolph.github.io' && location.pathname.startsWith('/open-ambilight/')) {
  const script = document.createElement('script');
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  script.defer = true;
  script.dataset.cfBeacon = JSON.stringify({ token: 'cff9f5872e544bc196bd422e80367df6' });
  document.head.append(script);
}
