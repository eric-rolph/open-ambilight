/* Independent test adapter for the public ETCLabs sACN receiver API.
 * Build outside Studio. Only the isolated test0 link receives data. */
#include <net/if.h>
#include <sacn/receiver.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

static void levels(sacn_receiver_t r, const EtcPalSockAddr *addr,
                   const SacnRemoteSource *src, const SacnRecvUniverseData *d,
                   void *ctx) {
  if (d->universe_id < 1 || d->universe_id > 101 || d->start_code ||
      d->preview || d->slot_range.address_count != 512 ||
      d->slot_range.start_address != 1)
    abort();
  unsigned char header[] = {d->universe_id, d->sequence, d->priority,
                            d->sync_universe >> 8, d->sync_universe & 255};
  flockfile(stdout);
  if (fwrite(header, 1, sizeof header, stdout) != sizeof header ||
      fwrite(d->values, 1, 512, stdout) != 512)
    abort();
  funlockfile(stdout);
}
static void lost(sacn_receiver_t r, uint16_t uni, const SacnLostSource *src,
                 size_t n, void *ctx) {}
static void sampled(sacn_receiver_t h, uint16_t u, void *p) {}
int main(void) {
  sacn_receiver_t rx[101];
  SacnMcastInterface nic = {{kEtcPalIpTypeV4, if_nametoindex("test0")}, 0};
  SacnNetintConfig opts = SACN_NETINT_CONFIG_DEFAULT_INIT;
  opts.netints = &nic;
  opts.num_netints = 1;
  if (!nic.iface.index)
    return 3;
  if (sacn_init(NULL, &opts) != kEtcPalErrOk)
    return 1;
  for (int i = 0; i < 101; i++) {
    SacnReceiverConfig cfg;
    sacn_receiver_config_init(&cfg);
    cfg.universe_id = i + 1;
    cfg.ip_supported = kSacnIpV4Only;
    cfg.callbacks.universe_data = levels;
    cfg.callbacks.sources_lost = lost;
    cfg.callbacks.sampling_period_ended = sampled;
    int rc = sacn_receiver_create(&cfg, &rx[i], NULL);
    if (rc) {
      fprintf(stderr, "receiver %d failed %d\n", i + 1, rc);
      return 2;
    }
  }
  fputs("READY\n", stderr);
  fflush(stderr);
  getchar();
  for (int i = 0; i < 101; i++)
    sacn_receiver_destroy(rx[i]);
  sacn_deinit();
  return 0;
}
