"""Isolated wire vectors, independent of the bridge encoder."""
from unittest import TestCase
from unittest.mock import patch, Mock
import socket
import struct
import json

from scripts.console_input import MergeConsole, UsbConsole, join_groups, parse_merge_plan

A, B = '192.0.2.4', '192.0.2.8'
ACN = b'\0\x10\0\0ASC-E1.17\0\0\0'
CID = b'Z'*16


def data(seq, slots=b'\x20\x30', *, priority=100, pap=False, flags=0, sync=0, u=1, cid=CID):
    l = len(slots)
    return (ACN + struct.pack('>HI16sHI64sBHBBHH',0x706e+l,4,cid,0x7058+l,2,b'Source',priority,
                              sync,seq,flags,u,0x700b+l) + b'\x02\xa1\0\0\0\x01' +
            struct.pack('>HB',l+1,221 if pap else 0) + slots)


def clock(seq, u=300, cid=CID):
    return ACN + struct.pack('>HI16sHIBHH',0x7021,8,cid,0x700b,1,seq,u,0)


def art(seq, slots=b'\x20\x30'):
    return b'Art-Net\0\0P\0\x0e' + bytes([seq,0,0,0,0,len(slots)]) + slots


def parameter_plan(**changes):
    # 16-bit pan (fine precedes coarse), 16-bit dimmer and an 8-bit color.
    universe = dict(universe=1, mode='mixed', pairs=[[4, 1], [2, 5]], intensity=[2])
    universe.update(changes)
    return dict(version=1, kind='console-merge', layout=0x1234abcd, universes=[universe])


def merged_source(protocol='sacn', **changes):
    plan = parse_merge_plan(json.dumps(parameter_plan(**changes)).encode())
    return MergeConsole(protocol, [A, B], merge_plan=plan)


class ParameterMergeTests(TestCase):
    def setUp(self):
        self.t = self.enterContext(patch('scripts.console_input.time.monotonic',return_value=100))
        self.s = merged_source()
        self.a = bytes([200, 20, 220, 210, 1])
        self.b = bytes([4, 19, 30, 7, 255])

    def test_last_change_is_per_parameter_and_ignores_refresh(self):
        s = self.s
        s.receive(data(1, self.a), A)
        s.receive(data(1, self.b), B)
        s.receive(data(2, self.a), A)
        raw = s.snapshot()
        self.assertEqual(raw[:14], b'OAC2\x01\x00\x00\x01\x00\x01\x12\x34\xab\xcd')
        self.assertEqual(raw[20:], bytes([4, 20, 30, 7, 1]))
        s.receive(data(3, bytes([199]) + self.a[1:]), A)
        self.assertEqual(s.snapshot()[20:], bytes([199, 20, 30, 210, 1]))
        s.receive(data(2, bytes([0, 255, 3, 0, 0])), A)  # out of order
        s.receive(data(2, self.b, u=2), B)  # outside the plan
        self.assertEqual(s.snapshot()[20:], bytes([199, 20, 30, 210, 1]))

    def test_incomplete_word_and_per_address_priorities(self):
        s = self.s
        s.receive(data(1, self.a), A)
        s.receive(data(1, self.b[:3], priority=170), B)
        self.assertEqual(s.snapshot()[20:], bytes([200, 20, 30, 210, 1]))
        s.receive(data(2, self.b), B)
        s.receive(data(3, bytes([0, 200, 1, 170, 90]), pap=True), B)
        self.assertEqual(s.snapshot()[20:], self.a)  # zero releases pair, weakest byte wins priority
        s.receive(data(4, bytes([100, 140, 150, 150, 145]), pap=True), B)
        self.assertEqual(s.snapshot()[20:], self.b)
        s.receive(data(5, flags=64), B)
        self.assertEqual(s.snapshot()[20:], self.a)

    def test_htp_whole_word_and_ltp_on_artnet(self):
        for mode, expected in [('htp', self.a), ('ltp', self.b)]:
            desk = merged_source('artnet', mode=mode)
            desk.receive(art(1, self.a+b'\x00'), A)
            desk.receive(art(1, self.b+b'\x00'), B)
            self.assertEqual(desk.snapshot()[20:], expected+b'\x00')

    def test_mixed_release_at_sync_then_timeout_fallback(self):
        s = self.s
        s.receive(data(1, self.a), A)
        s.receive(clock(1), B)
        s.receive(data(1, self.b, sync=300), B)
        self.assertEqual(s.snapshot()[20:], self.a)
        self.t.return_value += .5
        s.receive(data(2, self.a), A)
        s.receive(clock(2), B)
        self.assertEqual(s.snapshot()[20:], bytes([4, 20, 30, 7, 1]))
        self.assertEqual(int.from_bytes(s.snapshot()[16:18], 'big'), 500)
        self.t.return_value += 2
        self.assertEqual(s.snapshot()[20:], self.a)
        self.t.return_value += .5
        self.assertEqual(len(s.snapshot()), 14)

    def test_independent_universe_modes_and_start_mapping(self):
        plan = parameter_plan(mode='ltp')
        plan['universes'] += parameter_plan(universe=2,mode='htp')['universes']
        parsed = parse_merge_plan(json.dumps(plan).encode())
        s = MergeConsole('sacn', [A, B], start=101, merge_plan=parsed)
        for u in (101, 102):
            s.receive(data(1, self.a, u=u), A)
            s.receive(data(1, self.b, u=u), B)
        raw = s.snapshot()
        self.assertEqual(raw[6:10], bytes([0, 101, 0, 2]))
        self.assertEqual(raw[20:25], self.b)
        self.assertEqual(raw[31:], self.a)
        with self.assertRaises(ValueError):
            MergeConsole('artnet', [A, B], start=32767, merge_plan=parsed)

    def test_invalid_plans_do_not_degrade_to_byte_merge(self):
        for changes in [dict(mode='highest'),dict(pairs=[[1,3],[3,2]]),dict(pairs=[[1,1]]),
                        dict(pairs=[[0,1]]),dict(pairs=[[1,513]]),dict(pairs=[[2,True]]),
                        dict(intensity=[1]),dict(intensity=[2,2]),dict(universe=0),dict(extra=True)]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                merged_source(**changes)
        plan = parameter_plan()
        plan['universes'] *= 2
        for payload in [json.dumps(plan).encode(), b'{"kind":"console-merge","kind":"other"}',
                        b'{"version":1,"routes":[]}']:
            with self.assertRaises(ValueError):
                parse_merge_plan(payload)


class MergeTests(TestCase):
    def setUp(self):
        self.t = self.enterContext(patch('scripts.console_input.time.monotonic',return_value=100))
        self.s = MergeConsole('sacn',[A,B])

    def test_priority_tie_handover_and_termination(self):
        self.s.receive(data(1),A)
        self.s.receive(data(1,b'\x40\x10',cid=b'Y'*16),B)
        self.assertEqual(self.s.snapshot()[16:], b'\x40\x30')
        self.s.receive(data(2, priority=110),A)
        self.assertEqual(self.s.snapshot()[16:], b'\x20\x30')
        self.s.receive(data(3,flags=64),A)
        self.assertEqual(self.s.snapshot()[16:], b'\x40\x10')
        self.t.return_value += 2.5
        self.assertEqual(len(self.s.snapshot()),10)

    def test_pap_zero_short_revert_and_malformed(self):
        self.s.receive(data(1,b'\x64\x00',pap=True),A)
        self.s.receive(data(2,b'\x70\xff\x03'),A)
        self.s.receive(data(1,b'\x10\x25\x01'),B)
        self.s.receive(data(3,b'\xff',pap=True),A)
        self.assertEqual(self.s.snapshot()[16:], b'\x70\x25\x01')
        self.t.return_value += 2.4
        self.s.receive(data(4,b'\x71\xfe\x03'),A)
        self.t.return_value += .2
        self.assertEqual(self.s.snapshot()[16:], b'\x71\xfe\x03')

    def test_sync_isolation_rollover_and_loss_modes(self):
        self.s.receive(data(254,sync=300),A)
        self.assertEqual(self.s.snapshot()[16:], b'\x20\x30')
        self.s.receive(clock(255),A)
        self.s.receive(data(255,b'\x01',sync=300),A)
        self.s.receive(data(1,b'\x02',sync=300,u=2),A)
        for p,s in [(clock(0),B),(clock(0,301),A),(clock(0,cid=b'Y'*16),A),
                    (clock(255),A),(clock(0)[:-1],A)]:
            self.s.receive(p,s)
            self.assertEqual(self.s.snapshot()[16:], b'\x20\x30')
        self.s.receive(clock(0),A)
        raw = self.s.snapshot()
        self.assertEqual(raw[8:10], b'\x00\x02')
        self.assertEqual((raw[16],raw[-1]),(1,2))
        self.t.return_value += 2
        self.s.receive(data(0,b'\x04',sync=300),A)
        self.t.return_value += .6
        self.s.receive(data(1,b'\x05',sync=300),A)
        self.assertEqual(len(self.s.snapshot()),10)
        self.s.receive(data(2,b'\x06',sync=300,flags=32),A)
        self.assertEqual(self.s.snapshot()[16:],b'\x06')
        self.s.receive(clock(1),A)
        self.assertEqual(self.s.snapshot()[16:],b'\x06')

    def test_art_sync_and_merge_source_filter(self):
        s = MergeConsole('artnet',[A,B])
        sync = b'Art-Net\0\0R\0\x0e\0\0'
        s.receive(art(1),A)
        s.receive(sync,A)
        s.receive(art(2,b'\x50\x01'),A)
        s.receive(sync,B)
        s.receive(art(3,b'\xff\xff'),'192.0.2.9')
        self.assertEqual(s.snapshot()[16:], b'\x20\x30')
        s.receive(sync,A)
        self.assertEqual(s.snapshot()[16:], b'\x50\x01')
        s.receive(art(1,b'\x20\x30'),B)
        self.assertEqual(s.snapshot()[16:], b'\x50\x30')
        self.t.return_value += 4
        s.receive(art(1),A)
        self.assertEqual(s.snapshot()[16:], b'\x20\x30')

    def test_merge_alone_does_not_publish_synchronized_data(self):
        desk = MergeConsole('sacn',[A,B],synchronize=False)
        desk.receive(data(1,sync=300),A)
        desk.receive(data(1,sync=300,flags=32),B)
        desk.receive(clock(1),A)
        self.assertEqual(len(desk.snapshot()),10)
        desk.receive(data(2),A)
        self.assertEqual(desk.snapshot()[16:], b'\x20\x30')

    def test_expired_sync_flushes_fallback_without_a_new_packet(self):
        self.s.receive(clock(1),A)
        self.t.return_value += 2
        self.s.receive(data(1,sync=300,flags=32),A)
        self.assertEqual(len(self.s.snapshot()),10)
        self.t.return_value += .5
        self.assertEqual(self.s.snapshot()[16:], b'\x20\x30')

    def test_merged_snapshot_age_is_oldest_winner_including_priority(self):
        self.s.receive(data(1,b'\x96\x00',pap=True),A)
        self.t.return_value += 1
        self.s.receive(data(2),A)
        self.t.return_value += 1
        self.s.receive(data(1,b'\x40\x60'),B)
        raw = self.s.snapshot()
        self.assertEqual(raw[16:],b'\x20\x60')
        self.assertEqual(int.from_bytes(raw[12:14],'big'),2000)
        self.t.return_value += .5
        raw = self.s.snapshot()
        self.assertEqual(raw[16:],b'\x40\x60')
        self.assertEqual(int.from_bytes(raw[12:14],'big'),500)

    def test_usb_partial_errors_and_age(self):
        s = UsbConsole(7)
        raw = b'\x7e\x05\x04\0\0\0\x7e\xe7\xe7'
        s.feed(b'noise'+raw[:6])
        self.assertEqual(len(s.snapshot()),10)
        s.feed(raw[6:])
        self.assertEqual(s.snapshot()[4:],b'\x02\0\0\x01\0\x01\0\x07\0\0\0\x02\x7e\xe7')
        self.t.return_value += 2
        for offset in (1,4,5,8):
            s.feed(raw[:offset]+b'\x01'+raw[offset+1:])
        self.t.return_value += .5
        self.assertEqual(len(s.snapshot()),10)

    def test_multicast_groups(self):
        sock = Mock()
        join_groups(sock,A,['255-256','256'])
        self.assertEqual(sock.setsockopt.call_count,2)
        sock.setsockopt.assert_called_with(socket.IPPROTO_IP,socket.IP_ADD_MEMBERSHIP,
                                           socket.inet_aton('239.255.1.0')+socket.inet_aton(A))
        for invalid in ['1-513','0','64000','2-1','1-','']:
            with self.assertRaises(ValueError):
                join_groups(sock,A,[invalid])
