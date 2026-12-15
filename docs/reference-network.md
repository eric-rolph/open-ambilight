# Cross-check Nightfall on an independent receiver

On 15 December 2026 the [ETCLabs sACN receiver](https://github.com/ETCLabs/sACN/tree/92cfafccc9a9a22efa404a068da8940657939f64) decoded 32 frames, one from the middle of each cue, on all 101 universes. Each run compared 3,232 packets and 1,654,784 slot bytes per transport. Three successive runs matched every sequence, universe, slot, priority (120) and synchronization address (63999) over both unicast and multicast. The harness reads the library's public receiver callbacks. It makes no claim about synchronization latch behavior, network latency, end-to-end frame cadence, merger decisions or physical response.

The initial shared network namespace with multiple receiving interfaces missed multicast universes. The final test uses one receiving interface and an independent network stack at each end of a virtual Ethernet link. This leaves multiple-interface reception unqualified. Check the actual multicast subscriptions and receiver interfaces on site.

## Repeat the check

Use Linux with unprivileged network namespaces, iproute2, util-linux, Python 3.10+, a C toolchain, Git, CMake, libuuid development headers and the usual Studio Node dependencies. Run these commands from a source checkout. Build the independent library in a temporary directory. No third-party source or binary is bundled. The initial CMake configure fetches upstream dependencies.

```sh
set -eu
work=$(mktemp -d)
export work
python3 - <<'PY'
import json, os
from pathlib import Path
from scripts.check_transport import PLAN, ts
p = Path(os.environ['work'])
(p / 'routes.json').write_text(json.dumps(PLAN))
ts(p, 'encode')
PY

rev=92cfafccc9a9a22efa404a068da8940657939f64
git clone https://github.com/ETCLabs/sACN.git "$work/lib"
git -C "$work/lib" checkout --detach "$rev"
cmake -S "$work/lib" -B "$work/build"
cmake --build "$work/build" --parallel 4
headers="$work/build/_deps/etcpal-src/include"
cc -o "$work/rx" scripts/reference/receiver.c -I"$work/lib/include" \
  -I"$headers" -I"$headers/os/linux" "$work/build/src/libsACN.a" \
  "$work/build/_deps/etcpal-build/src/libEtcPal.a" -luuid -lpthread -lm
sh scripts/reference/isolate.sh "$work/rx" "$work/samples.json" "$rev" "$work"
```

The test creates fresh private network namespaces and exits on setup failure. It uses a local link with documentation addresses and no external interface. It writes two result files in the temporary directory. Keep the sample hash with both results. To repeat, supply a fresh result directory. An unavailable namespace is a failed setup. Never run this test on a venue LAN.

For the separate device-management exercise, see [the RDMnet verification record](rig-discovery.md#verification-boundary).
