"""Isolated wire vectors, independent of the bridge encoder."""
from unittest import TestCase
from unittest.mock import patch, Mock
import socket
import struct

from scripts.console_input import MergeConsole, UsbConsole, join_groups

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
