"""Offline wire and browser-helper tests for the passive graphic monitor."""
from contextlib import closing
from http.client import HTTPConnection
import json
import socket
import struct
from threading import Event, Thread
import time
import unittest

from scripts.idn_preview import Preview, ORIGIN, ingest, server

SOURCE = ("127.0.0.1", 4555)
# Fixed fixture for graphic channel 3, discrete frames, service 7. XY16 RGB8.
DICTIONARY = bytes.fromhex("4200 4010 4210 4010 527e 5214 51cc 0000")
ORIGIN_SAMPLE = bytes.fromhex("8000 0000 000000")
END_SAMPLE = bytes.fromhex("7fff 0123 20b0ff")


def sample(seq=1, *, config=True, mode=2, kind=None, payload=None, timestamp=0, channel=3,
           flags=1, desc=DICTIONARY, command=64):
    body = bytes([len(desc)//4, flags, 7, mode]) + desc if config else b""
    body += struct.pack(">I", 40000) + (payload if payload is not None else ORIGIN_SAMPLE + END_SAMPLE)
    return struct.pack(">BBHHBBI", command, 0, seq, len(body)+8, (192 if config else 128)+channel,
                       mode if kind is None else kind, timestamp)+body


class PreviewTest(unittest.TestCase):
    def setUp(self):
        self.p = Preview(SOURCE[0], 3)

    def read(self, packet, t=0, source=SOURCE):
        self.p.feed(packet, source, t)
        return self.p.snapshot(t)

    def test_layout_and_blanking(self):
        body = ORIGIN_SAMPLE + END_SAMPLE + ORIGIN_SAMPLE + END_SAMPLE
        state = self.read(sample(payload=body, command=65))
        self.assertEqual(state["ackRequests"], 1)
        self.assertEqual(state["frame"]["segments"], [(-32768,0,32767,291,32,176,255)]*2)
        # Dictionary order varies. Y8 green8 X8 intensity8, with a modifier and padding.
        desc = bytes.fromhex("1100 4210 5214 4200 5c10 0000")
        state = self.read(sample(2, desc=desc, payload=bytes.fromhex("00000000 ff8080ff")))
        self.assertEqual(state["frame"]["segments"], [(0,0,-32768,-256,0,128,0)])

    def test_gaps_rollover_and_reacquisition(self):
        self.read(sample(65535))
        self.assertIsNotNone(self.read(sample(0,config=False))["frame"])
        self.assertEqual(self.read(sample(0))["rejected"], 1)
        self.assertIsNone(self.read(sample(2,config=False))["frame"])
        self.assertEqual(self.read(sample(3))["gaps"], 1)
        self.assertIsNone(self.read(sample(4,flags=3))["frame"])
        self.assertIsNone(self.read(sample(5,config=False))["frame"])
        self.assertIsNotNone(self.read(sample(6))["frame"])
        self.assertIsNone(self.read(bytes.fromhex("4600 0007"))["frame"])
        self.assertIsNone(self.read(sample(6), .01)["frame"])
        self.assertIsNotNone(self.read(sample(1), .6)["frame"])

    def test_wrong_source_channel_and_expiry(self):
        self.assertIsNone(self.read(sample(),source=("127.0.0.2",4555))["frame"])
        self.assertIsNone(self.read(sample(channel=4))["frame"])
        self.assertIsNotNone(self.read(sample(2))["frame"])
        self.assertEqual(self.read(sample(3),.1, ("127.0.0.1",4000))["received"],1)
        self.assertEqual(self.read(sample(3,channel=4),.45)["ageMs"],450)
        self.assertIsNone(self.p.snapshot(.51)["frame"])
        self.assertIsNone(self.read(sample(4,config=False),.52)["frame"])
        self.assertIsNotNone(self.read(sample(),1.2,("127.0.0.1",4000))["frame"])

    def test_corrupt_and_unsupported_packets_do_not_leave_old_art(self):
        for bad in [sample(2)[:-1],sample(2,mode=3),sample(2,kind=4),sample(2,payload=b"\0"),
                    sample(2,desc=b"\0"*16),sample(2,desc=b"\xff"*16),sample(2,flags=17),
                    sample(2,payload=END_SAMPLE),sample(2,payload=END_SAMPLE*8193)]:
            self.setUp()
            self.read(sample())
            self.assertIsNone(self.read(bad)["frame"])
            self.assertEqual(self.p.rejected,1)
        self.assertEqual(self.read(sample(3,payload=b""))["frame"]["samples"],0)

    def test_wave_timing_and_bounds(self):
        payload=(ORIGIN_SAMPLE+END_SAMPLE)*1600
        state=self.read(sample(mode=1,payload=payload,timestamp=2**32-40000))
        self.assertTrue(state["frame"]["clipped"])
        self.assertEqual(len(state["frame"]["segments"]),1500)
        self.assertEqual(self.read(sample(2,mode=1,payload=payload,timestamp=0))["discontinuities"],0)
        self.assertEqual(self.read(sample(3,mode=1,payload=payload,timestamp=10))["discontinuities"],1)

    def test_frame_reassembly_at_byte_boundaries_and_timestamp_wrap(self):
        def continuation(seq, timestamp, last, body, channel=3):
            return struct.pack(">BBHHBBI",64,0,seq,len(body)+8,(192 if last else 128)+channel,
                               0xc0,timestamp)+body
        self.read(sample())
        raw=ORIGIN_SAMPLE+END_SAMPLE
        state=self.read(sample(2,kind=3,timestamp=0xffffffff,payload=raw[:3]))
        self.assertIsNone(state["frame"])
        self.assertIsNone(self.read(continuation(3,0,False,raw[3:9]))["frame"])
        self.read(continuation(4,55,True,b"x",channel=4))
        state=self.read(continuation(5,1,True,raw[9:]))
        self.assertEqual(state["frame"]["segments"],[(-32768,0,32767,291,32,176,255)])
        self.assertEqual(state["frame"]["timestampUs"],0xffffffff)
        self.assertEqual(state["frame"]["fragments"],3)
        self.assertEqual(state["received"],2)
        self.assertIsNone(self.read(continuation(6,2,True,raw))["frame"])
        for seq,stamp in [(8,17),(9,1)]:
            self.read(sample(7,kind=3,payload=raw[:6]))
            self.assertIsNone(self.read(continuation(seq,stamp,True,raw[6:]))["frame"])
            self.setUp()
        self.read(sample(kind=3))
        self.read(sample(2,channel=5),.3)
        self.assertIsNone(self.read(continuation(3,1,True,raw),.51)["frame"])
        self.assertIsNotNone(self.read(sample(4),.52)["frame"])

    def test_fragment_flood_and_abort_drop_partial_art(self):
        self.read(sample(kind=3))
        for i in range(1,257):
            state=self.read(struct.pack(">BBHHBBIB",64,0,i+1,9,131,0xc0,i,0))
        self.assertEqual(state["rejected"],1)
        self.assertIsNone(self.p.pending)
        self.read(sample(258,kind=3))
        self.read(bytes.fromhex("4600 0103"))
        self.assertIsNone(self.p.pending)

    def test_xyz_24bit_hint_and_monochrome(self):
        desc=bytes.fromhex("4200 4010 4010 4210 4220 4100 5c10 0000")
        payload=bytes(7)+bytes.fromhex("812345 01 05 10 ff")
        frame=self.read(sample(desc=desc,payload=payload))["frame"]
        self.assertTrue(frame["flattened"])
        self.assertEqual(frame["segments"],[(0,0,-32477,256,63,63,63)])
        desc=bytes.fromhex("4200 4210 4101 527e")
        body=bytes(4)+bytes.fromhex("01 02 41 ff ff ff 00 ff")
        self.assertEqual(self.read(sample(2,desc=desc,payload=body))["frame"]["segments"],[(0,0,256,512,63,0,0)])

    def test_loopback_only_udp_no_ack_and_origin_checked_http(self):
        stop = Event()
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as src, socket.socket(
            socket.AF_INET, socket.SOCK_DGRAM
        ) as dest, server(self.p,0) as http:
            dest.bind(("127.0.0.1",0))
            src.bind(("127.0.0.1",0))
            src.settimeout(.15)
            receiver = Thread(target=ingest,args=(dest,self.p,stop))
            local = Thread(target=http.serve_forever,args=(.02,))
            receiver.start()
            local.start()
            try:
                src.sendto(sample(command=65),dest.getsockname())
                with self.assertRaises(socket.timeout):
                    src.recvfrom(64)
                deadline=time.monotonic()+1
                while not self.p.received and time.monotonic()<deadline:
                    time.sleep(.01)
                for origin, expected in [(ORIGIN,200),("https://example.com",403)]:
                    with closing(HTTPConnection(*http.server_address, timeout=1)) as client:
                        client.request("GET","/api/idn-preview",headers={"Origin":origin})
                        with client.getresponse() as response:
                            self.assertEqual(response.status,expected)
                            if expected==200:
                                self.assertEqual(json.loads(response.read())["received"],1)
            finally:
                stop.set()
                http.shutdown()
                receiver.join()
                local.join()
