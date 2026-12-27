// Written from tests/fixtures/projects/v2 by `pnpm contracts`. Do not edit by hand.
import type { Project } from "./generated";

/** The project that every package tests against. Not a real product. */
export const example: Project = {
  "manifest": {
    "schema_version": 2,
    "id": "desk-arm",
    "name": "Größe – desk arm",
    "created_at": "2026-12-27T04:00:00Z",
    "up": [
      0.0,
      1.0,
      0.0
    ]
  },
  "brief": "# Desk arm\n\nHolds a lamp, and *moves* it. Costs less than 30 €.\n",
  "parts": [
    {
      "id": "arm",
      "name": "Arm",
      "count": 1,
      "mass": {
        "from": "calculated",
        "material_id": "pla-spool",
        "process": {
          "process": "printed",
          "settings": {
            "layer_mm": 0.2,
            "line_mm": 0.4,
            "walls": 3,
            "top_layers": 4,
            "bottom_layers": 4,
            "infill": 0.15,
            "supports": false
          }
        },
        "geometry": {
          "volume": {
            "state": "known",
            "number": 5760.0,
            "unit": "mm3",
            "evidence": {
              "supplied_by": "openform",
              "obtained": "calculated",
              "source": "The shape of the part",
              "date": "2026-12-24"
            }
          },
          "centre": {
            "state": "known",
            "at_mm": [
              0.0,
              3.0,
              0.0
            ],
            "evidence": {
              "supplied_by": "openform",
              "obtained": "calculated",
              "source": "The shape of the part",
              "date": "2026-12-24"
            }
          },
          "volume_inertia": {
            "state": "known",
            "moments": [
              86400.0,
              3141120.0,
              3089280.0
            ],
            "products": [
              0.0,
              0.0,
              0.0
            ],
            "evidence": {
              "supplied_by": "openform",
              "obtained": "calculated",
              "source": "The shape of the part",
              "date": "2026-12-24"
            }
          }
        },
        "masses": [
          {
            "mass": {
              "state": "known",
              "number": 0.0046,
              "unit": "kg",
              "evidence": {
                "supplied_by": "openform",
                "obtained": "sliced",
                "source": "Example slicer",
                "date": "2026-12-24"
              }
            },
            "made_for": "4434eee74964793ae5aeb6c07d4f8327"
          }
        ]
      },
      "pins": [],
      "joined_pins": [],
      "shared_limits": [],
      "settings": {}
    },
    {
      "id": "base",
      "name": "Base",
      "count": 1,
      "mass": {
        "from": "calculated",
        "material_id": "al-6061",
        "process": {
          "process": "solid"
        },
        "geometry": {
          "volume": {
            "state": "known",
            "number": 36000.0,
            "unit": "mm3",
            "evidence": {
              "supplied_by": "openform",
              "obtained": "calculated",
              "source": "The shape of the part",
              "date": "2026-12-24"
            }
          },
          "centre": {
            "state": "known",
            "at_mm": [
              0.0,
              5.0,
              0.0
            ],
            "evidence": {
              "supplied_by": "openform",
              "obtained": "calculated",
              "source": "The shape of the part",
              "date": "2026-12-24"
            }
          },
          "volume_inertia": {
            "state": "known",
            "moments": [
              11100000.0,
              21600000.0,
              11100000.0
            ],
            "products": [
              0.0,
              0.0,
              0.0
            ],
            "evidence": {
              "supplied_by": "openform",
              "obtained": "calculated",
              "source": "The shape of the part",
              "date": "2026-12-24"
            }
          }
        },
        "masses": []
      },
      "pins": [],
      "joined_pins": [],
      "shared_limits": [],
      "settings": {}
    },
    {
      "id": "board",
      "name": "Uno",
      "count": 1,
      "mass": {
        "from": "supplied",
        "mass": {
          "state": "known",
          "number": 0.025,
          "unit": "kg",
          "evidence": {
            "supplied_by": "manufacturer",
            "obtained": "datasheet",
            "source": "Example datasheet",
            "date": "2026-12-24"
          }
        },
        "centre_of_gravity": {
          "state": "unknown",
          "reason": "Not measured yet."
        },
        "inertia": {
          "state": "unknown",
          "reason": "Not measured yet."
        }
      },
      "pins": [
        {
          "id": "5v",
          "label": "5V",
          "role": "source",
          "can": [],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "known",
            "number": 0.4,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "a4",
          "label": "A4",
          "role": "input_or_output",
          "can": [
            "analog_in",
            "i2c_data"
          ],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "known",
            "number": 0.02,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "a5",
          "label": "A5",
          "role": "input_or_output",
          "can": [
            "analog_in",
            "i2c_clock"
          ],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "known",
            "number": 0.02,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "d13",
          "label": "13",
          "role": "input_or_output",
          "can": [
            "spi_clock"
          ],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "known",
            "number": 0.02,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "d2",
          "label": "2",
          "role": "input_or_output",
          "can": [
            "interrupt"
          ],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "known",
            "number": 0.02,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "d9",
          "label": "~9",
          "role": "input_or_output",
          "can": [
            "pwm"
          ],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "known",
            "number": 0.02,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "gnd-1",
          "label": "GND",
          "role": "ground",
          "can": [],
          "volts": {
            "state": "known",
            "number": 0.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "gnd-2",
          "label": "GND",
          "role": "ground",
          "can": [],
          "volts": {
            "state": "known",
            "number": 0.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        }
      ],
      "joined_pins": [
        [
          "gnd-1",
          "gnd-2"
        ]
      ],
      "shared_limits": [
        {
          "name": "All pins of the chip",
          "pins": [
            "a4",
            "a5",
            "d13",
            "d2",
            "d9"
          ],
          "max_amps": {
            "state": "known",
            "number": 0.2,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          }
        }
      ],
      "settings": {},
      "twin_model": "uno-r3"
    },
    {
      "id": "button",
      "name": "Push button",
      "count": 1,
      "mass": {
        "from": "supplied",
        "mass": {
          "state": "unknown",
          "reason": "Not weighed yet."
        },
        "centre_of_gravity": {
          "state": "unknown",
          "reason": "Not measured yet."
        },
        "inertia": {
          "state": "unknown",
          "reason": "Not measured yet."
        }
      },
      "pins": [
        {
          "id": "a1",
          "label": "A1",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "a2",
          "label": "A2",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "b1",
          "label": "B1",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "b2",
          "label": "B2",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        }
      ],
      "joined_pins": [
        [
          "a1",
          "a2"
        ],
        [
          "b1",
          "b2"
        ]
      ],
      "shared_limits": [],
      "settings": {},
      "twin_model": "push-button"
    },
    {
      "id": "lid",
      "name": "Lid",
      "count": 1,
      "mass": {
        "from": "calculated",
        "material_id": "al-6061",
        "process": {
          "process": "solid"
        },
        "geometry": {
          "volume": {
            "state": "known",
            "number": 1000.0,
            "unit": "mm3",
            "evidence": {
              "supplied_by": "user",
              "obtained": "measured",
              "date": "2026-12-20"
            }
          },
          "centre": {
            "state": "known",
            "at_mm": [
              0.0,
              5.0,
              0.0
            ],
            "evidence": {
              "supplied_by": "user",
              "obtained": "measured",
              "date": "2026-12-20"
            }
          },
          "volume_inertia": {
            "state": "unknown",
            "reason": "It has not been worked out yet."
          }
        },
        "masses": []
      },
      "pins": [],
      "joined_pins": [],
      "shared_limits": [],
      "settings": {}
    },
    {
      "id": "light",
      "name": "Red light",
      "count": 1,
      "mass": {
        "from": "supplied",
        "mass": {
          "state": "unknown",
          "reason": "Not weighed yet."
        },
        "centre_of_gravity": {
          "state": "unknown",
          "reason": "Not measured yet."
        },
        "inertia": {
          "state": "unknown",
          "reason": "Not measured yet."
        }
      },
      "pins": [
        {
          "id": "minus",
          "label": "Short leg",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "plus",
          "label": "Long leg",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        }
      ],
      "joined_pins": [],
      "shared_limits": [],
      "settings": {
        "colour": {
          "kind": "word",
          "value": "red"
        },
        "forward_voltage": {
          "kind": "measured",
          "value": {
            "state": "known",
            "number": 2.0,
            "unit": "V",
            "range": {
              "low": 1.8,
              "high": 2.2
            },
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          }
        },
        "max_current": {
          "kind": "measured",
          "value": {
            "state": "known",
            "number": 0.02,
            "unit": "A",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          }
        }
      },
      "twin_model": "light"
    },
    {
      "id": "resistor",
      "name": "Resistor 220 Ω",
      "count": 1,
      "mass": {
        "from": "supplied",
        "mass": {
          "state": "unknown",
          "reason": "Not weighed yet."
        },
        "centre_of_gravity": {
          "state": "unknown",
          "reason": "Not measured yet."
        },
        "inertia": {
          "state": "unknown",
          "reason": "Not measured yet."
        }
      },
      "pins": [
        {
          "id": "a",
          "label": "A",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "b",
          "label": "B",
          "role": "passive",
          "can": [],
          "volts": {
            "state": "unknown",
            "reason": "It takes whatever its circuit gives it."
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        }
      ],
      "joined_pins": [],
      "shared_limits": [],
      "settings": {
        "resistance": {
          "kind": "measured",
          "value": {
            "state": "known",
            "number": 220.0,
            "unit": "ohm",
            "range": {
              "low": 209.0,
              "high": 231.0
            },
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          }
        }
      },
      "twin_model": "resistor"
    },
    {
      "id": "servo",
      "name": "Servo",
      "count": 3,
      "mass": {
        "from": "supplied",
        "mass": {
          "state": "known",
          "number": 0.009,
          "unit": "kg",
          "evidence": {
            "supplied_by": "manufacturer",
            "obtained": "datasheet",
            "source": "Example servo datasheet",
            "date": "2026-12-01"
          }
        },
        "centre_of_gravity": {
          "state": "unknown",
          "reason": "The datasheet does not give it."
        },
        "inertia": {
          "state": "known",
          "moments": [
            1.0,
            2.0,
            2.5
          ],
          "products": [
            0.0,
            0.0,
            0.0
          ],
          "about_mm": [
            0.0,
            1.5,
            0.0
          ],
          "axes": [
            [
              1.0,
              0.0,
              0.0
            ],
            [
              0.0,
              1.0,
              0.0
            ],
            [
              0.0,
              0.0,
              1.0
            ]
          ],
          "evidence": {
            "supplied_by": "agent",
            "obtained": "estimate",
            "source": "Worked out from the outline",
            "date": "2026-12-21"
          }
        }
      },
      "pins": [
        {
          "id": "ground",
          "label": "GND",
          "role": "ground",
          "can": [],
          "volts": {
            "state": "known",
            "number": 0.0,
            "unit": "V",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "power",
          "label": "5V",
          "role": "supply",
          "can": [],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "range": {
              "low": 4.8,
              "high": 6.0
            },
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        },
        {
          "id": "signal",
          "label": "Signal",
          "role": "input",
          "can": [],
          "volts": {
            "state": "known",
            "number": 5.0,
            "unit": "V",
            "range": {
              "low": 3.0,
              "high": 6.0
            },
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "max_amps": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "place": {
            "state": "unknown",
            "reason": "Not measured yet."
          }
        }
      ],
      "joined_pins": [],
      "shared_limits": [],
      "settings": {},
      "actuator": {
        "moves": "turns",
        "control": {
          "control": "pulse",
          "shortest": {
            "state": "known",
            "number": 0.000544,
            "unit": "s",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "position_at_shortest": {
            "state": "known",
            "number": 0.0,
            "unit": "deg",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "longest": {
            "state": "known",
            "number": 0.0024,
            "unit": "s",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "position_at_longest": {
            "state": "known",
            "number": 180.0,
            "unit": "deg",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "shortest_accepted": {
            "state": "known",
            "number": 0.0004,
            "unit": "s",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "longest_accepted": {
            "state": "known",
            "number": 0.0026,
            "unit": "s",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          },
          "longest_gap": {
            "state": "unknown",
            "reason": "The datasheet does not give it."
          },
          "dead_band": {
            "state": "known",
            "number": 5e-6,
            "unit": "s",
            "evidence": {
              "supplied_by": "manufacturer",
              "obtained": "datasheet",
              "source": "Example datasheet",
              "date": "2026-12-24"
            }
          }
        },
        "ratings": [
          {
            "volts": {
              "state": "known",
              "number": 5.0,
              "unit": "V",
              "evidence": {
                "supplied_by": "manufacturer",
                "obtained": "datasheet",
                "source": "Example datasheet",
                "date": "2026-12-24"
              }
            },
            "stall_strength": {
              "state": "known",
              "number": 150.0,
              "unit": "N*mm",
              "evidence": {
                "supplied_by": "manufacturer",
                "obtained": "datasheet",
                "source": "Example datasheet",
                "date": "2026-12-24"
              }
            },
            "free_speed": {
              "state": "known",
              "number": 600.0,
              "unit": "deg/s",
              "evidence": {
                "supplied_by": "manufacturer",
                "obtained": "datasheet",
                "source": "Example datasheet",
                "date": "2026-12-24"
              }
            },
            "free_amps": {
              "state": "known",
              "number": 0.12,
              "unit": "A",
              "evidence": {
                "supplied_by": "manufacturer",
                "obtained": "datasheet",
                "source": "Example datasheet",
                "date": "2026-12-24"
              }
            },
            "stall_amps": {
              "state": "known",
              "number": 0.7,
              "unit": "A",
              "evidence": {
                "supplied_by": "manufacturer",
                "obtained": "datasheet",
                "source": "Example datasheet",
                "date": "2026-12-24"
              }
            },
            "idle_amps": {
              "state": "unknown",
              "reason": "The datasheet does not give it."
            }
          }
        ],
        "inertia": {
          "state": "unknown",
          "reason": "The datasheet does not give it."
        }
      },
      "twin_model": "servo"
    }
  ],
  "materials": [
    {
      "id": "al-6061",
      "name": "Aluminium 6061",
      "family": "metal",
      "properties": {
        "density": [
          {
            "value": {
              "state": "known",
              "number": 2.7e-6,
              "unit": "kg/mm3",
              "range": {
                "low": 2.68e-6,
                "high": 2.72e-6
              },
              "evidence": {
                "supplied_by": "published_reference",
                "obtained": "reference",
                "source": "Example handbook",
                "date": "2026-01-02",
                "licence": "CC-BY-4.0",
                "conditions": "20 °C"
              }
            }
          }
        ],
        "friction": [
          {
            "value": {
              "state": "unknown",
              "reason": "The source does not give it."
            }
          }
        ]
      }
    },
    {
      "id": "pla",
      "name": "PLA",
      "family": "filament",
      "maker": "Example",
      "properties": {
        "density": [
          {
            "value": {
              "state": "known",
              "number": 1.24e-6,
              "unit": "kg/mm3",
              "range": {
                "low": 1.21e-6,
                "high": 1.27e-6
              },
              "evidence": {
                "supplied_by": "manufacturer",
                "obtained": "datasheet",
                "source": "Example datasheet",
                "date": "2026-12-24"
              }
            }
          }
        ],
        "tensile_strength": [
          {
            "value": {
              "state": "known",
              "number": 50.0,
              "unit": "N/mm2",
              "evidence": {
                "supplied_by": "agent",
                "obtained": "datasheet",
                "source": "Example PLA datasheet",
                "date": "2026-12-22",
                "confirmed_by_user": "2026-12-23"
              }
            },
            "direction": "along_layers"
          }
        ]
      }
    },
    {
      "id": "pla-spool",
      "name": "PLA, the open spool",
      "family": "filament",
      "based_on": "pla",
      "maker": "Example",
      "properties": {
        "density": [
          {
            "value": {
              "state": "known",
              "number": 1.25e-6,
              "unit": "kg/mm3",
              "evidence": {
                "supplied_by": "user",
                "obtained": "measured",
                "date": "2026-12-24"
              }
            }
          }
        ]
      }
    }
  ],
  "requirements": [
    {
      "id": "r1",
      "text": "Lifts 200 g",
      "priority": "must"
    }
  ],
  "tasks": [
    {
      "id": "t1",
      "title": "Clear the lid",
      "detail": "",
      "state": "accepted",
      "waits_for": [],
      "requirements": [
        "r1"
      ],
      "discipline": "mechanical",
      "done_when": [
        {
          "text": "The lid clears the arm by 1 mm at every angle.",
          "checked_by": {
            "by": "reviewer"
          }
        }
      ]
    },
    {
      "id": "t2",
      "title": "Test the lift",
      "detail": "At full reach.",
      "state": "queued",
      "waits_for": [
        "t1"
      ],
      "requirements": [
        "r1"
      ],
      "done_when": [
        {
          "text": "The motion test passes.",
          "checked_by": {
            "by": "command",
            "program": "openform-check",
            "arguments": [
              "motion"
            ]
          }
        },
        {
          "text": "It looks right.",
          "checked_by": {
            "by": "user"
          }
        }
      ],
      "budget": {
        "money": {
          "millionths": 2000000,
          "currency": "USD"
        },
        "minutes": 30
      }
    }
  ],
  "instances": [
    {
      "id": "arm",
      "part_id": "arm",
      "name": "Arm",
      "place": {
        "state": "known",
        "at_mm": [
          40.0,
          34.0,
          0.0
        ],
        "turn": [
          0.0,
          0.0,
          0.0,
          1.0
        ]
      },
      "held": false
    },
    {
      "id": "base",
      "part_id": "base",
      "name": "Base",
      "place": {
        "state": "known",
        "at_mm": [
          0.0,
          0.0,
          0.0
        ],
        "turn": [
          0.0,
          0.0,
          0.0,
          1.0
        ]
      },
      "held": true
    },
    {
      "id": "board",
      "part_id": "board",
      "name": "Uno",
      "place": {
        "state": "known",
        "at_mm": [
          0.0,
          10.0,
          45.0
        ],
        "turn": [
          0.0,
          0.0,
          0.0,
          1.0
        ]
      },
      "held": false
    },
    {
      "id": "button",
      "part_id": "button",
      "name": "Button",
      "place": {
        "state": "unknown",
        "reason": "Not placed yet."
      },
      "held": false
    },
    {
      "id": "lid",
      "part_id": "lid",
      "name": "Lid",
      "place": {
        "state": "known",
        "at_mm": [
          0.0,
          60.0,
          0.0
        ],
        "turn": [
          0.0,
          0.0,
          0.0,
          1.0
        ]
      },
      "held": false
    },
    {
      "id": "light",
      "part_id": "light",
      "name": "Light",
      "place": {
        "state": "unknown",
        "reason": "Not placed yet."
      },
      "held": false
    },
    {
      "id": "resistor",
      "part_id": "resistor",
      "name": "Resistor",
      "place": {
        "state": "unknown",
        "reason": "Not placed yet."
      },
      "held": false
    },
    {
      "id": "shoulder",
      "part_id": "servo",
      "name": "Shoulder servo",
      "place": {
        "state": "known",
        "at_mm": [
          0.0,
          10.0,
          0.0
        ],
        "turn": [
          0.0,
          0.7071067811865476,
          0.0,
          0.7071067811865476
        ]
      },
      "held": false
    }
  ],
  "joints": [
    {
      "id": "board-on-base",
      "name": "Board on base",
      "parent": "base",
      "child": "board",
      "moves": {
        "motion": "fixed"
      }
    },
    {
      "id": "lid-on-base",
      "name": "Lid on base",
      "parent": "base",
      "child": "lid",
      "moves": {
        "motion": "fixed"
      }
    },
    {
      "id": "servo-in-base",
      "name": "Servo in base",
      "parent": "base",
      "child": "shoulder",
      "moves": {
        "motion": "fixed"
      }
    },
    {
      "id": "shoulder-turn",
      "name": "Shoulder",
      "parent": "shoulder",
      "child": "arm",
      "moves": {
        "motion": "turns",
        "about_mm": [
          0.0,
          34.0,
          0.0
        ],
        "axis": [
          0.0,
          0.0,
          1.0
        ],
        "lowest": {
          "state": "known",
          "number": 0.0,
          "unit": "deg",
          "evidence": {
            "supplied_by": "user",
            "obtained": "estimate",
            "date": "2026-12-24"
          }
        },
        "highest": {
          "state": "known",
          "number": 135.0,
          "unit": "deg",
          "evidence": {
            "supplied_by": "user",
            "obtained": "estimate",
            "date": "2026-12-24"
          }
        },
        "friction": {
          "state": "unknown",
          "reason": "Not measured yet."
        },
        "to_start": {
          "state": "unknown",
          "reason": "Not measured yet."
        }
      },
      "driven_by": {
        "motor": "shoulder",
        "ratio": 1.0,
        "offset": 0.0,
        "efficiency": {
          "state": "known",
          "number": 1.0,
          "unit": "1",
          "evidence": {
            "supplied_by": "user",
            "obtained": "estimate",
            "date": "2026-12-24"
          }
        }
      }
    }
  ],
  "wires": [
    {
      "id": "button-ground",
      "from": {
        "instance_id": "button",
        "pin_id": "b1"
      },
      "to": {
        "instance_id": "board",
        "pin_id": "gnd-1"
      },
      "colour": "black"
    },
    {
      "id": "button-signal",
      "from": {
        "instance_id": "board",
        "pin_id": "d2"
      },
      "to": {
        "instance_id": "button",
        "pin_id": "a1"
      },
      "colour": "yellow"
    },
    {
      "id": "light-ground",
      "from": {
        "instance_id": "light",
        "pin_id": "minus"
      },
      "to": {
        "instance_id": "board",
        "pin_id": "gnd-2"
      },
      "colour": "black"
    },
    {
      "id": "light-power",
      "from": {
        "instance_id": "board",
        "pin_id": "d13"
      },
      "to": {
        "instance_id": "resistor",
        "pin_id": "a"
      },
      "colour": "green"
    },
    {
      "id": "light-resistor",
      "from": {
        "instance_id": "resistor",
        "pin_id": "b"
      },
      "to": {
        "instance_id": "light",
        "pin_id": "plus"
      },
      "colour": "green"
    },
    {
      "id": "servo-ground",
      "from": {
        "instance_id": "board",
        "pin_id": "gnd-1"
      },
      "to": {
        "instance_id": "shoulder",
        "pin_id": "ground"
      },
      "colour": "brown"
    },
    {
      "id": "servo-power",
      "from": {
        "instance_id": "board",
        "pin_id": "5v"
      },
      "to": {
        "instance_id": "shoulder",
        "pin_id": "power"
      },
      "colour": "red"
    },
    {
      "id": "servo-signal",
      "from": {
        "instance_id": "board",
        "pin_id": "d9"
      },
      "to": {
        "instance_id": "shoulder",
        "pin_id": "signal"
      },
      "colour": "orange"
    }
  ],
  "friction": [
    {
      "id": "al-on-pla",
      "materials": [
        "al-6061",
        "pla"
      ],
      "at_rest": [
        {
          "state": "known",
          "number": 0.3,
          "unit": "1",
          "range": {
            "low": 0.2,
            "high": 0.4
          },
          "evidence": {
            "supplied_by": "agent",
            "obtained": "estimate",
            "source": "A guess, to be measured",
            "date": "2026-12-24"
          }
        }
      ],
      "sliding": []
    }
  ],
  "simulations": [
    {
      "id": "press",
      "name": "Hold the button for a second",
      "boards": [
        {
          "instance_id": "board",
          "firmware": {
            "artifact_id": "firmware",
            "version": 1
          }
        }
      ],
      "start": [
        {
          "joint_id": "shoulder-turn",
          "position": 0.0
        }
      ],
      "contact": "is_reported",
      "inputs": [
        {
          "at_seconds": 0.5,
          "input": {
            "input": "press",
            "instance_id": "button"
          }
        },
        {
          "at_seconds": 1.5,
          "input": {
            "input": "let_go",
            "instance_id": "button"
          }
        }
      ],
      "seconds": 3.0
    }
  ],
  "artifacts": [
    {
      "id": "firmware",
      "name": "Arm firmware",
      "kind": "firmware",
      "versions": [
        {
          "version": 1,
          "made_at": "2026-12-25T10:05:00Z",
          "made_by": {
            "who": "openform"
          },
          "tool": {
            "name": "arduino:avr, with Servo 1.3.0",
            "version": "1.8.6"
          },
          "sources": [
            {
              "source": {
                "from": "artifact",
                "artifact_id": "sketch"
              },
              "revision": "80a12ef8e3bab787ceda53e9a3cab41895555e02eb924d095ea075816fb798c3"
            }
          ],
          "files": [
            {
              "path": "firmware/arm.hex",
              "bytes": 5592,
              "sha256": "9eb974ff0a4717e175074a5c14d5efb6a4a48a7d0a29dcbf5144739453b312a1"
            }
          ]
        }
      ]
    },
    {
      "id": "parts-list",
      "name": "Parts list",
      "kind": "parts_list",
      "versions": [
        {
          "version": 1,
          "made_at": "2026-12-25T11:00:00Z",
          "made_by": {
            "who": "openform"
          },
          "tool": {
            "name": "openform",
            "version": "0.1.0"
          },
          "sources": [
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "arm"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "base"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "board"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "button"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "lid"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "light"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "resistor"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7b2652e71fb224bd0ee1a2a62b131782"
            },
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "part",
                  "id": "servo"
                },
                "fields": [
                  "count"
                ]
              },
              "revision": "7dc24029c919d7d6fbcc60c9ef21d0b4"
            }
          ],
          "files": [
            {
              "path": "reports/parts.md",
              "bytes": 166,
              "sha256": "9ff93b960ae3dc61e6ee04cce11e3bcab0090508f91179d3f1f744a9b147a0da"
            }
          ]
        }
      ]
    },
    {
      "id": "reach",
      "name": "Reach of the shoulder",
      "kind": "test_report",
      "about": {
        "record": "joint",
        "id": "shoulder-turn"
      },
      "versions": [
        {
          "version": 1,
          "made_at": "2026-12-25T12:00:00Z",
          "made_by": {
            "who": "agent",
            "agent_id": "ravi"
          },
          "sources": [
            {
              "source": {
                "from": "record",
                "target": {
                  "record": "joint",
                  "id": "shoulder-turn"
                },
                "fields": [
                  "moves",
                  "driven_by"
                ]
              },
              "revision": "27c4896a5d990b016d414e6c97c5858e"
            },
            {
              "source": {
                "from": "artifact",
                "artifact_id": "firmware"
              },
              "revision": "de3382ccdd5a77e5ca4af5bacb2bc58a0409d4a75e279b140ae911b6d3aae2bf"
            }
          ],
          "files": [
            {
              "path": "reports/reach.md",
              "bytes": 94,
              "sha256": "131f167ec0ac79c8c68813cd4d140935c8892b9ec7a106edffb28733edafc145"
            }
          ]
        }
      ]
    },
    {
      "id": "sketch",
      "name": "Arm sketch",
      "kind": "sketch",
      "versions": [
        {
          "version": 1,
          "made_at": "2026-12-24T10:00:00Z",
          "made_by": {
            "who": "agent",
            "agent_id": "mara"
          },
          "sources": [],
          "files": [
            {
              "path": "firmware/arm.ino",
              "bytes": 215,
              "sha256": "7f2efcd41e43bc9c50d6b70ce7c72724d02b627dd0bc78362171e8c26147bfa5"
            }
          ]
        },
        {
          "version": 2,
          "made_at": "2026-12-25T10:00:00Z",
          "made_by": {
            "who": "user"
          },
          "sources": [],
          "files": [
            {
              "path": "firmware/arm.ino",
              "bytes": 281,
              "sha256": "f998a3353fdce0be51a233b1931e59ff472e17aeea6149feaf1230faf250c002"
            }
          ]
        }
      ]
    }
  ]
};
