#!/bin/sh
# Run in a fresh unprivileged Linux user namespace with private network and proc.
set -eu
if [ "$#" -ne 4 ]; then
  echo "Usage: sh isolate.sh /path/to/receiver /absolute/samples.json SOURCE_REVISION /absolute/result-directory" >&2
  exit 1
fi
cd "$(dirname "$0")"
exec timeout 35 unshare -Urnm -pf --kill-child --mount-proc sh -ec '
  ip link set lo up
  unshare -n sleep 40 &
  target=$!
  # The child must have a different network namespace before we add its link.
  tries=0
  while [ "$(readlink /proc/self/ns/net)" = "$(readlink /proc/$target/ns/net)" ]; do
    tries=$((tries+1))
    [ "$tries" -le 100 ] || exit 1
    sleep 0.01
  done
  ip link add lab0 type veth peer name test0 netns "$target"
  ip link set lab0 multicast on up
  ip addr add 192.0.2.18/24 dev lab0
  ip route add 224.0.0.0/4 dev lab0
  nsenter -t "$target" -n ip link set lo up
  nsenter -t "$target" -n ip link set test0 multicast on up
  nsenter -t "$target" -n ip addr add 192.0.2.17/24 dev test0
  nsenter -t "$target" -n ip route add 224.0.0.0/4 dev test0
  python3 -B compare.py "$target" "$@"
' isolated "$@"
