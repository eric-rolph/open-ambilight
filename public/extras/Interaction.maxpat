{
  "patcher": {
    "fileversion": 1,
    "appversion": {
      "major": 9,
      "minor": 0,
      "revision": 8,
      "architecture": "x64",
      "modernui": 1
    },
    "classnamespace": "box",
    "rect": [
      105,
      92,
      754,
      570
    ],
    "openinpresentation": 1,
    "default_fontsize": 12.0,
    "default_fontname": "Arial",
    "bgcolor": [
      0.07451,
      0.10588,
      0.17255,
      1.0
    ],
    "autosave": 0,
    "boxes": [
      {
        "box": {
          "id": "label-0",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            24,
            1146,
            470,
            25.200000000000003
          ],
          "fontsize": 12,
          "text": "OPEN AMBILIGHT     /     INTERACTION",
          "textcolor": [
            0.41961,
            0.90588,
            0.75686,
            1.0
          ],
          "fontface": 1,
          "presentation": 1,
          "presentation_rect": [
            24,
            16,
            470,
            25.200000000000003
          ]
        }
      },
      {
        "box": {
          "id": "label-1",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            22,
            1172,
            420,
            47.6
          ],
          "fontsize": 26,
          "text": "Glass keys",
          "textcolor": [
            0.96471,
            0.97255,
            1.0,
            1.0
          ],
          "fontface": 1,
          "presentation": 1,
          "presentation_rect": [
            22,
            42,
            420,
            47.6
          ]
        }
      },
      {
        "box": {
          "id": "label-2",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            24,
            1221,
            566,
            26.8
          ],
          "fontsize": 13,
          "text": "Play a key or enable MIDI. The latest note leads.",
          "textcolor": [
            0.68235,
            0.73333,
            0.82745,
            1.0
          ],
          "fontface": 0,
          "presentation": 1,
          "presentation_rect": [
            24,
            91,
            566,
            26.8
          ]
        }
      },
      {
        "box": {
          "id": "release",
          "maxclass": "textbutton",
          "numinlets": 1,
          "numoutlets": 3,
          "patching_rect": [
            830,
            65,
            128,
            28
          ],
          "mode": 0,
          "text": "Release",
          "texton": "Release",
          "fontsize": 13,
          "fontface": 1,
          "rounded": 7,
          "bgcolor": [
            0.16471,
            0.20784,
            0.29412,
            1.0
          ],
          "bgoncolor": [
            0.26275,
            0.29804,
            0.36078,
            1.0
          ],
          "textcolor": [
            0.96078,
            0.96863,
            0.99216,
            1.0
          ],
          "textoncolor": [
            0.96078,
            0.96863,
            0.99216,
            1.0
          ],
          "gradient": 0,
          "outlettype": [
            "",
            "",
            "int"
          ],
          "presentation": 1,
          "presentation_rect": [
            584,
            40,
            138,
            42
          ]
        }
      },
      {
        "box": {
          "id": "keys",
          "maxclass": "kslider",
          "numinlets": 2,
          "numoutlets": 2,
          "patching_rect": [
            24,
            64,
            336,
            53
          ],
          "mode": 2,
          "range": 48,
          "offset": 36,
          "whitekeycolor": [
            0.89804,
            0.91373,
            0.98039,
            1.0
          ],
          "blackkeycolor": [
            0.10196,
            0.13725,
            0.22353,
            1.0
          ],
          "selectioncolor": [
            0.41961,
            0.90588,
            0.75686,
            1.0
          ],
          "outlettype": [
            "int",
            "int"
          ],
          "presentation": 1,
          "presentation_rect": [
            26,
            131,
            696,
            109
          ]
        }
      },
      {
        "box": {
          "id": "label-5",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            24,
            1388,
            100,
            28.400000000000002
          ],
          "fontsize": 14,
          "text": "Gesture",
          "textcolor": [
            0.89804,
            0.91373,
            0.98039,
            1.0
          ],
          "fontface": 1,
          "presentation": 1,
          "presentation_rect": [
            24,
            258,
            100,
            28.400000000000002
          ]
        }
      },
      {
        "box": {
          "id": "indicator",
          "maxclass": "slider",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            852,
            442,
            130,
            20
          ],
          "size": 1.0,
          "floatoutput": 1,
          "orientation": 1,
          "ignoreclick": 1,
          "bgcolor": [
            0.18824,
            0.23137,
            0.32157,
            1.0
          ],
          "elementcolor": [
            0.41961,
            0.90588,
            0.75686,
            1.0
          ],
          "outlettype": [
            ""
          ],
          "presentation": 1,
          "presentation_rect": [
            130,
            260,
            592,
            20
          ]
        }
      },
      {
        "box": {
          "id": "midi",
          "maxclass": "textbutton",
          "numinlets": 1,
          "numoutlets": 3,
          "patching_rect": [
            654,
            80,
            128,
            28
          ],
          "mode": 1,
          "text": "Enable MIDI",
          "texton": "MIDI on",
          "fontsize": 13,
          "fontface": 1,
          "rounded": 7,
          "bgcolor": [
            0.16471,
            0.20784,
            0.29412,
            1.0
          ],
          "bgoncolor": [
            0.0902,
            0.40392,
            0.32157,
            1.0
          ],
          "textcolor": [
            0.96078,
            0.96863,
            0.99216,
            1.0
          ],
          "textoncolor": [
            0.96078,
            0.96863,
            0.99216,
            1.0
          ],
          "gradient": 0,
          "outlettype": [
            "",
            "",
            "int"
          ],
          "presentation": 1,
          "presentation_rect": [
            26,
            309,
            184,
            41
          ]
        }
      },
      {
        "box": {
          "id": "label-8",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            231,
            1447,
            500,
            26.8
          ],
          "fontsize": 13,
          "text": "MIDI notes on all enabled Max ports and channels",
          "textcolor": [
            0.68235,
            0.73333,
            0.82745,
            1.0
          ],
          "fontface": 0,
          "presentation": 1,
          "presentation_rect": [
            231,
            317,
            500,
            26.8
          ]
        }
      },
      {
        "box": {
          "id": "osc",
          "maxclass": "textbutton",
          "numinlets": 1,
          "numoutlets": 3,
          "patching_rect": [
            805,
            525,
            128,
            28
          ],
          "mode": 1,
          "text": "Send preview",
          "texton": "Sending preview",
          "fontsize": 13,
          "fontface": 1,
          "rounded": 7,
          "bgcolor": [
            0.16471,
            0.20784,
            0.29412,
            1.0
          ],
          "bgoncolor": [
            0.0902,
            0.40392,
            0.32157,
            1.0
          ],
          "textcolor": [
            0.96078,
            0.96863,
            0.99216,
            1.0
          ],
          "textoncolor": [
            0.96078,
            0.96863,
            0.99216,
            1.0
          ],
          "gradient": 0,
          "outlettype": [
            "",
            "",
            "int"
          ],
          "presentation": 1,
          "presentation_rect": [
            26,
            365,
            184,
            41
          ]
        }
      },
      {
        "box": {
          "id": "label-10",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            231,
            1503,
            500,
            26.8
          ],
          "fontsize": 13,
          "text": "OSC   /   127.0.0.1   /   UDP 9000   /   preview level",
          "textcolor": [
            0.68235,
            0.73333,
            0.82745,
            1.0
          ],
          "fontface": 0,
          "presentation": 1,
          "presentation_rect": [
            231,
            373,
            500,
            26.8
          ]
        }
      },
      {
        "box": {
          "id": "label-11",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            24,
            1565,
            185,
            28.400000000000002
          ],
          "fontsize": 14,
          "text": "Sound level",
          "textcolor": [
            0.89804,
            0.91373,
            0.98039,
            1.0
          ],
          "fontface": 1,
          "presentation": 1,
          "presentation_rect": [
            24,
            435,
            185,
            28.400000000000002
          ]
        }
      },
      {
        "box": {
          "id": "volume",
          "maxclass": "slider",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            522,
            722,
            130,
            20
          ],
          "size": 1.0,
          "floatoutput": 1,
          "orientation": 1,
          "ignoreclick": 0,
          "bgcolor": [
            0.18824,
            0.23137,
            0.32157,
            1.0
          ],
          "elementcolor": [
            0.75294,
            0.63922,
            1.0,
            1.0
          ],
          "outlettype": [
            ""
          ],
          "presentation": 1,
          "presentation_rect": [
            232,
            435,
            490,
            26
          ]
        }
      },
      {
        "box": {
          "id": "label-13",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            24,
            1608,
            705,
            26.8
          ],
          "fontsize": 13,
          "text": "Starts muted. Select your audio output and enable DSP in Max, then raise the level.",
          "textcolor": [
            0.68235,
            0.73333,
            0.82745,
            1.0
          ],
          "fontface": 0,
          "presentation": 1,
          "presentation_rect": [
            24,
            478,
            705,
            26.8
          ]
        }
      },
      {
        "box": {
          "id": "label-14",
          "maxclass": "comment",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            24,
            1646,
            695,
            25.200000000000003
          ],
          "fontsize": 12,
          "text": "Single voice    /    8 s hold limit    /    Local preview only",
          "textcolor": [
            0.61569,
            0.67059,
            0.83137,
            1.0
          ],
          "fontface": 0,
          "presentation": 1,
          "presentation_rect": [
            24,
            516,
            695,
            25.200000000000003
          ]
        }
      },
      {
        "box": {
          "id": "touch-id",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            138,
            52,
            23
          ],
          "text": "+ 128",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "touch-event",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            175,
            73,
            23
          ],
          "text": "pack i i",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "notes",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 3,
          "patching_rect": [
            424,
            60,
            59,
            23
          ],
          "text": "notein",
          "outlettype": [
            "int",
            "int",
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "midi-id",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            424,
            137,
            199,
            23
          ],
          "text": "expr $i1 + 128 * ($i2 + 1)",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "midi-event",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            424,
            175,
            73,
            23
          ],
          "text": "pack i i",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "midi-gate",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            423,
            213,
            73,
            23
          ],
          "text": "gate 1 0",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "input-order",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            650,
            140,
            52,
            23
          ],
          "text": "t i b",
          "outlettype": [
            "int",
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "event",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            24,
            247,
            87,
            23
          ],
          "text": "unpack i i",
          "outlettype": [
            "int",
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "store",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            393,
            281,
            52,
            23
          ],
          "text": "t i i",
          "outlettype": [
            "int",
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "priority",
          "maxclass": "newobj",
          "numinlets": 3,
          "numoutlets": 1,
          "patching_rect": [
            24,
            316,
            248,
            23
          ],
          "text": "if $i2 > 0 || $i1 == $i3 then $i1",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "velocity",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            395,
            353,
            44,
            23
          ],
          "text": "i 0",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "owner",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 3,
          "patching_rect": [
            24,
            355,
            66,
            23
          ],
          "text": "t b i i",
          "outlettype": [
            "bang",
            "int",
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "pitch",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            397,
            52,
            23
          ],
          "text": "% 128",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "register",
          "maxclass": "newobj",
          "numinlets": 3,
          "numoutlets": 1,
          "patching_rect": [
            24,
            435,
            87,
            23
          ],
          "text": "clip 36 84",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "frequency",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            24,
            472,
            45,
            23
          ],
          "text": "mtof",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "glide",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            507,
            87,
            23
          ],
          "text": "pack 0. 24",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "pitch-line",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 2,
          "patching_rect": [
            24,
            542,
            87,
            23
          ],
          "text": "line~ 220.",
          "outlettype": [
            "signal",
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "timeout",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            690,
            218,
            87,
            23
          ],
          "text": "delay 8000",
          "outlettype": [
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "reset",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            816,
            251,
            44,
            23
          ],
          "text": "t 0",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "bounded",
          "maxclass": "newobj",
          "numinlets": 3,
          "numoutlets": 1,
          "patching_rect": [
            395,
            392,
            87,
            23
          ],
          "text": "clip 0 127",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "normalized",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            395,
            430,
            59,
            23
          ],
          "text": "/ 127.",
          "outlettype": [
            "float"
          ]
        }
      },
      {
        "box": {
          "id": "route",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 4,
          "patching_rect": [
            395,
            469,
            80,
            23
          ],
          "text": "t f f f f",
          "outlettype": [
            "float",
            "float",
            "float",
            "float"
          ]
        }
      },
      {
        "box": {
          "id": "held",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            840,
            714,
            45,
            23
          ],
          "text": "f 0.",
          "outlettype": [
            "float"
          ]
        }
      },
      {
        "box": {
          "id": "down",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            648,
            505,
            45,
            23
          ],
          "text": "> 0.",
          "outlettype": [
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "edge",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            648,
            543,
            52,
            23
          ],
          "text": "t i i",
          "outlettype": [
            "int",
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "clock",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            725,
            651,
            80,
            23
          ],
          "text": "metro 100",
          "outlettype": [
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "key-state",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 3,
          "patching_rect": [
            649,
            590,
            66,
            23
          ],
          "text": "sel 0 1",
          "outlettype": [
            "bang",
            "bang",
            ""
          ]
        }
      },
      {
        "box": {
          "id": "stop",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            622,
            643,
            73,
            23
          ],
          "text": "t b stop",
          "outlettype": [
            "bang",
            ""
          ]
        }
      },
      {
        "box": {
          "id": "open",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            805,
            569,
            52,
            23
          ],
          "text": "t i i",
          "outlettype": [
            "int",
            "int"
          ]
        }
      },
      {
        "box": {
          "id": "off",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 2,
          "patching_rect": [
            895,
            618,
            52,
            23
          ],
          "text": "sel 0",
          "outlettype": [
            "bang",
            ""
          ]
        }
      },
      {
        "box": {
          "id": "zero",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            895,
            660,
            45,
            23
          ],
          "text": "t 0.",
          "outlettype": [
            "float"
          ]
        }
      },
      {
        "box": {
          "id": "closing",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            1010,
            618,
            80,
            23
          ],
          "text": "closebang",
          "outlettype": [
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "gate",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            802,
            765,
            73,
            23
          ],
          "text": "gate 1 0",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "address",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            755,
            811,
            276,
            23
          ],
          "text": "prepend /open-ambilight/preview/level",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "local",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 0,
          "patching_rect": [
            755,
            854,
            171,
            23
          ],
          "text": "udpsend 127.0.0.1 9000"
        }
      },
      {
        "box": {
          "id": "envelope",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            397,
            562,
            87,
            23
          ],
          "text": "pack 0. 60",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "amp-line",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 2,
          "patching_rect": [
            397,
            605,
            73,
            23
          ],
          "text": "line~ 0.",
          "outlettype": [
            "signal",
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "ratio-0",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            590,
            73,
            23
          ],
          "text": "*~ 1.000",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "partial-0",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            633,
            59,
            23
          ],
          "text": "cycle~",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "ratio-1",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            150,
            590,
            73,
            23
          ],
          "text": "*~ 2.007",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "partial-1",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            150,
            633,
            59,
            23
          ],
          "text": "cycle~",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "ratio-2",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            276,
            590,
            73,
            23
          ],
          "text": "*~ 3.012",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "partial-2",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            276,
            633,
            59,
            23
          ],
          "text": "cycle~",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "bell",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            150,
            678,
            66,
            23
          ],
          "text": "*~ 0.32",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "glass",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            276,
            678,
            66,
            23
          ],
          "text": "*~ 0.16",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "bright",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            154,
            728,
            44,
            23
          ],
          "text": "*~",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "voice",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            779,
            44,
            23
          ],
          "text": "*~",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "limit",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            522,
            774,
            59,
            23
          ],
          "text": "* 0.10",
          "outlettype": [
            "float"
          ]
        }
      },
      {
        "box": {
          "id": "fade",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            522,
            818,
            87,
            23
          ],
          "text": "pack 0. 85",
          "outlettype": [
            ""
          ]
        }
      },
      {
        "box": {
          "id": "gain",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 2,
          "patching_rect": [
            522,
            856,
            73,
            23
          ],
          "text": "line~ 0.",
          "outlettype": [
            "signal",
            "bang"
          ]
        }
      },
      {
        "box": {
          "id": "master",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 1,
          "patching_rect": [
            24,
            903,
            44,
            23
          ],
          "text": "*~",
          "outlettype": [
            "signal"
          ]
        }
      },
      {
        "box": {
          "id": "speakers",
          "maxclass": "newobj",
          "numinlets": 2,
          "numoutlets": 0,
          "patching_rect": [
            24,
            954,
            73,
            23
          ],
          "text": "dac~ 1 2"
        }
      },
      {
        "box": {
          "id": "init",
          "maxclass": "newobj",
          "numinlets": 1,
          "numoutlets": 1,
          "patching_rect": [
            514,
            22,
            87,
            23
          ],
          "text": "loadmess 0",
          "outlettype": [
            ""
          ]
        }
      }
    ],
    "lines": [
      {
        "patchline": {
          "source": [
            "keys",
            0
          ],
          "destination": [
            "touch-id",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "touch-id",
            0
          ],
          "destination": [
            "touch-event",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "keys",
            1
          ],
          "destination": [
            "touch-event",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "notes",
            0
          ],
          "destination": [
            "midi-id",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "midi-id",
            0
          ],
          "destination": [
            "midi-event",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "notes",
            2
          ],
          "destination": [
            "midi-id",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "notes",
            1
          ],
          "destination": [
            "midi-event",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "midi-event",
            0
          ],
          "destination": [
            "midi-gate",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "midi",
            0
          ],
          "destination": [
            "input-order",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "input-order",
            0
          ],
          "destination": [
            "midi-gate",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "touch-event",
            0
          ],
          "destination": [
            "event",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "midi-gate",
            0
          ],
          "destination": [
            "event",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "event",
            1
          ],
          "destination": [
            "store",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "store",
            1
          ],
          "destination": [
            "velocity",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "store",
            0
          ],
          "destination": [
            "priority",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "event",
            0
          ],
          "destination": [
            "priority",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "priority",
            0
          ],
          "destination": [
            "owner",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "owner",
            0
          ],
          "destination": [
            "velocity",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "owner",
            2
          ],
          "destination": [
            "priority",
            2
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "owner",
            1
          ],
          "destination": [
            "pitch",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "pitch",
            0
          ],
          "destination": [
            "register",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "register",
            0
          ],
          "destination": [
            "frequency",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "frequency",
            0
          ],
          "destination": [
            "glide",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "glide",
            0
          ],
          "destination": [
            "pitch-line",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "velocity",
            0
          ],
          "destination": [
            "bounded",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "bounded",
            0
          ],
          "destination": [
            "normalized",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "normalized",
            0
          ],
          "destination": [
            "route",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "input-order",
            1
          ],
          "destination": [
            "reset",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "release",
            0
          ],
          "destination": [
            "reset",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "timeout",
            0
          ],
          "destination": [
            "reset",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "reset",
            0
          ],
          "destination": [
            "bounded",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "route",
            3
          ],
          "destination": [
            "indicator",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "route",
            2
          ],
          "destination": [
            "held",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "route",
            1
          ],
          "destination": [
            "down",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "down",
            0
          ],
          "destination": [
            "edge",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "edge",
            0
          ],
          "destination": [
            "key-state",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "key-state",
            0
          ],
          "destination": [
            "stop",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "stop",
            0
          ],
          "destination": [
            "held",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "stop",
            1
          ],
          "destination": [
            "timeout",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "edge",
            1
          ],
          "destination": [
            "clock",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "clock",
            0
          ],
          "destination": [
            "held",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "key-state",
            1
          ],
          "destination": [
            "timeout",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "closing",
            0
          ],
          "destination": [
            "zero",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "osc",
            0
          ],
          "destination": [
            "open",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "open",
            0
          ],
          "destination": [
            "gate",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "gate",
            0
          ],
          "destination": [
            "address",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "address",
            0
          ],
          "destination": [
            "local",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "open",
            1
          ],
          "destination": [
            "off",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "off",
            0
          ],
          "destination": [
            "zero",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "zero",
            0
          ],
          "destination": [
            "gate",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "held",
            0
          ],
          "destination": [
            "gate",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "route",
            0
          ],
          "destination": [
            "envelope",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "envelope",
            0
          ],
          "destination": [
            "amp-line",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "pitch-line",
            0
          ],
          "destination": [
            "ratio-0",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "ratio-0",
            0
          ],
          "destination": [
            "partial-0",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "pitch-line",
            0
          ],
          "destination": [
            "ratio-1",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "ratio-1",
            0
          ],
          "destination": [
            "partial-1",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "pitch-line",
            0
          ],
          "destination": [
            "ratio-2",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "ratio-2",
            0
          ],
          "destination": [
            "partial-2",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "partial-1",
            0
          ],
          "destination": [
            "bell",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "bell",
            0
          ],
          "destination": [
            "bright",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "partial-2",
            0
          ],
          "destination": [
            "glass",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "glass",
            0
          ],
          "destination": [
            "bright",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "amp-line",
            0
          ],
          "destination": [
            "bright",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "bright",
            0
          ],
          "destination": [
            "voice",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "partial-0",
            0
          ],
          "destination": [
            "voice",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "amp-line",
            0
          ],
          "destination": [
            "voice",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "volume",
            0
          ],
          "destination": [
            "limit",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "limit",
            0
          ],
          "destination": [
            "fade",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "fade",
            0
          ],
          "destination": [
            "gain",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "voice",
            0
          ],
          "destination": [
            "master",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "master",
            0
          ],
          "destination": [
            "speakers",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "master",
            0
          ],
          "destination": [
            "speakers",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "gain",
            0
          ],
          "destination": [
            "master",
            1
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "init",
            0
          ],
          "destination": [
            "volume",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "init",
            0
          ],
          "destination": [
            "midi",
            0
          ]
        }
      },
      {
        "patchline": {
          "source": [
            "init",
            0
          ],
          "destination": [
            "osc",
            0
          ]
        }
      }
    ]
  }
}
