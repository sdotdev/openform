// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.
import type { Attempt, Batch, Event, Lease, MassReport, MergeConflict, Reply, Request, Reservation } from "./generated";

export const events: Event[] = [
  {
    "event_id": "e1",
    "sequence": 1,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "connection.opened",
    "payload": {
      "provider": "codex",
      "program": "codex",
      "version": "0.1",
      "can_resume": true
    }
  },
  {
    "event_id": "e2",
    "sequence": 2,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "connection.closed",
    "payload": {
      "provider": "codex",
      "reason": "program_ended",
      "problem": {
        "kind": "usage_limit",
        "message": "The plan's limit is used up. Try again at 14:00."
      }
    }
  },
  {
    "event_id": "e3",
    "sequence": 3,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "account.changed",
    "payload": {
      "provider": "opencode",
      "status": "not_reported"
    }
  },
  {
    "event_id": "e4",
    "sequence": 4,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "usage.reported",
    "payload": {
      "provider": "codex",
      "plan": "plus",
      "windows": [
        {
          "name": "5 hours",
          "used_percent": 42,
          "resets": "1970-01-01T00:00:00Z"
        }
      ]
    }
  },
  {
    "event_id": "e5",
    "sequence": 5,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "plan.updated",
    "payload": {
      "steps": [
        {
          "text": "Write the brief",
          "state": "now"
        }
      ]
    }
  },
  {
    "event_id": "e6",
    "sequence": 6,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "models.listed",
    "payload": {
      "provider": "codex",
      "models": [
        {
          "id": "gpt-6-luna",
          "name": "GPT-6 Luna"
        }
      ]
    }
  },
  {
    "event_id": "e7",
    "sequence": 7,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "connection.changed",
    "payload": {
      "provider": "codex"
    }
  },
  {
    "event_id": "e8",
    "sequence": 8,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "kind": "session.ready",
    "payload": {
      "provider": "codex",
      "resumed": false
    }
  },
  {
    "event_id": "e9",
    "sequence": 9,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "turn.started",
    "payload": {
      "prompt": "Make the lid 2 mm taller",
      "asked_by": {
        "who": "user"
      }
    }
  },
  {
    "event_id": "e10",
    "sequence": 10,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "reply.text",
    "payload": {
      "block": "b1",
      "first_piece": 0,
      "last_piece": 4,
      "text": "Done — the lid is 2 mm taller."
    }
  },
  {
    "event_id": "e11",
    "sequence": 11,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "tool.started",
    "payload": {
      "call": "call_1",
      "tool": "edit",
      "label": "Change lid height",
      "part_id": "lid"
    }
  },
  {
    "event_id": "e12",
    "sequence": 12,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "tool.renamed",
    "payload": {
      "call": "call_1",
      "label": "Edit parts/lid.json"
    }
  },
  {
    "event_id": "e13",
    "sequence": 13,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "tool.output",
    "payload": {
      "call": "call_1",
      "first_piece": 0,
      "last_piece": 0,
      "text": "ok\n"
    }
  },
  {
    "event_id": "e14",
    "sequence": 14,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "tool.ended",
    "payload": {
      "call": "call_1",
      "outcome": "completed",
      "summary": "Lid is 42 mm",
      "files": [
        {
          "path": "parts/lid.json"
        }
      ],
      "interrupted": false
    }
  },
  {
    "event_id": "e15",
    "sequence": 15,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "approval.requested",
    "payload": {
      "approval_id": "approval-1",
      "asked_by": "agent",
      "call": "call_1",
      "title": "Run npm install",
      "details": {
        "command": "npm install",
        "folder": "/work",
        "hosts": [],
        "raw": {
          "cwd": "/work"
        }
      },
      "choices": [
        "allow_once",
        "refuse"
      ]
    }
  },
  {
    "event_id": "e16",
    "sequence": 16,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "run_id": "run-1",
    "kind": "approval.requested",
    "payload": {
      "approval_id": "approval-2",
      "asked_by": "openform",
      "title": "Download the printer slicer, 90 MB",
      "details": {
        "hosts": [
          "example.com"
        ],
        "raw": null,
        "raw_left_out_bytes": 300000
      },
      "choices": [
        "allow_once",
        "allow_for_run",
        "refuse"
      ],
      "for_run": {
        "allows": {
          "action": "install",
          "programs": [
            {
              "name": "slicer",
              "version": "1.2.3",
              "sha256": "abababababababababababababababababababababababababababababababab"
            }
          ]
        },
        "times": 1
      }
    }
  },
  {
    "event_id": "e17",
    "sequence": 17,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "kind": "project.changed",
    "payload": {
      "by": {
        "who": "agent",
        "agent_id": "mara"
      },
      "changes": [
        {
          "target": {
            "record": "part",
            "id": "lid"
          },
          "revision": "5f1c"
        },
        {
          "target": {
            "record": "brief"
          }
        }
      ],
      "during": [
        "session-1"
      ]
    }
  },
  {
    "event_id": "e18",
    "sequence": 18,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "kind": "changes.set_aside",
    "payload": {
      "items": [
        {
          "id": "aside-1",
          "target": {
            "record": "brief"
          },
          "why": "goals"
        }
      ],
      "not_kept": 1,
      "during": [
        "session-1"
      ]
    }
  },
  {
    "event_id": "e19",
    "sequence": 19,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "approval.closed",
    "payload": {
      "approval_id": "approval-1",
      "asked_by": "agent",
      "outcome": "withdrawn",
      "interrupted": true
    }
  },
  {
    "event_id": "e20",
    "sequence": 20,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "turn.added",
    "payload": {
      "text": "And make it blue"
    }
  },
  {
    "event_id": "e21",
    "sequence": 21,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "model.picked",
    "payload": {
      "model": "gpt-6-luna",
      "effort": "low",
      "size": "quick"
    }
  },
  {
    "event_id": "e22",
    "sequence": 22,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "session_id": "s1",
    "turn_id": "turn-1",
    "kind": "turn.ended",
    "payload": {
      "outcome": "failed",
      "problem": {
        "kind": "usage_limit",
        "message": "The plan's limit is used up. Try again at 14:00."
      },
      "interrupted": false
    }
  },
  {
    "event_id": "e23",
    "sequence": 23,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "kind": "run.started",
    "payload": {
      "name": "Build the desk arm",
      "started_by": {
        "who": "user"
      }
    }
  },
  {
    "event_id": "e24",
    "sequence": 24,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "kind": "run.ended",
    "payload": {
      "outcome": "failed",
      "problem": {
        "kind": "other",
        "message": "openform was closed during this run."
      },
      "interrupted": true
    }
  },
  {
    "event_id": "e25",
    "sequence": 25,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "agent.joined",
    "payload": {
      "name": "Mara",
      "discipline": "mechanical",
      "tier": "discipline",
      "reports_to": "lead",
      "provider": "codex"
    }
  },
  {
    "event_id": "e26",
    "sequence": 26,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "attempt_id": "try-1",
    "agent_id": "mara",
    "kind": "attempt.started",
    "payload": {
      "title": "Clear the lid",
      "from": {
        "who": "agent",
        "agent_id": "lead"
      },
      "continues": "try-0"
    }
  },
  {
    "event_id": "e27",
    "sequence": 27,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "attempt_id": "try-1",
    "agent_id": "mara",
    "kind": "attempt.ended",
    "payload": {
      "state": "interrupted",
      "reason": "The program ended",
      "cost": {
        "state": "unknown",
        "reason": "The provider does not say"
      },
      "tokens": {
        "input": 1200
      }
    }
  },
  {
    "event_id": "e28",
    "sequence": 28,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "attempt_id": "try-1",
    "agent_id": "mara",
    "kind": "merge.finished",
    "payload": {
      "files": [],
      "changes": [
        {
          "target": {
            "record": "part",
            "id": "lid"
          },
          "revision": "5f1c"
        },
        {
          "target": {
            "record": "brief"
          }
        }
      ]
    }
  },
  {
    "event_id": "e29",
    "sequence": 29,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "attempt_id": "try-1",
    "agent_id": "mara",
    "kind": "merge.conflicted",
    "payload": {
      "id": "k1",
      "attempt_id": "try-1",
      "at": {
        "at": "record",
        "target": {
          "record": "requirement",
          "id": "r1"
        }
      },
      "base": {
        "side": "record",
        "now": {
          "record": {
            "record": "requirement",
            "value": {
              "id": "r1",
              "text": "Lifts 200 g",
              "priority": "must"
            }
          },
          "revision": "5f1c"
        }
      },
      "project": {
        "side": "record",
        "now": {
          "record": {
            "record": "requirement",
            "value": {
              "id": "r1",
              "text": "Lifts 200 g",
              "priority": "must"
            }
          },
          "revision": "5f1c"
        }
      },
      "attempt": {
        "side": "gone"
      }
    }
  },
  {
    "event_id": "e30",
    "sequence": 30,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "attempt_id": "try-1",
    "agent_id": "mara",
    "kind": "merge.resolved",
    "payload": {
      "conflict_id": "k1",
      "resolution": {
        "kept": "neither",
        "by": {
          "who": "user"
        }
      }
    }
  },
  {
    "event_id": "e31",
    "sequence": 31,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "kind": "task.state",
    "payload": {
      "state": "blocked",
      "reason": "Waiting for the servo's size",
      "waits_for": []
    }
  },
  {
    "event_id": "e32",
    "sequence": 32,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "message.public",
    "payload": {
      "text": "The lid clears now",
      "to": {
        "who": "user"
      }
    }
  },
  {
    "event_id": "e33",
    "sequence": 33,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "handoff.sent",
    "payload": {
      "to": "firmware",
      "artifact": {
        "artifact_id": "sketch",
        "version": 2
      },
      "summary": "Lid moved up 2 mm"
    }
  },
  {
    "event_id": "e34",
    "sequence": 34,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "cursor.pointed",
    "payload": {
      "part_id": "lid"
    }
  },
  {
    "event_id": "e35",
    "sequence": 35,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "cursor.left",
    "payload": {}
  },
  {
    "event_id": "e36",
    "sequence": 36,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "drawing.removed",
    "payload": {
      "drawing_ids": [
        "d1"
      ]
    }
  },
  {
    "event_id": "e37",
    "sequence": 37,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "kind": "artifact.published",
    "payload": {
      "artifact": {
        "artifact_id": "sketch",
        "version": 2
      }
    }
  },
  {
    "event_id": "e38",
    "sequence": 38,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "kind": "test.recorded",
    "payload": {
      "name": "Lid clearance",
      "passed": true,
      "evidence": "2.0 mm at 135°",
      "tested": [
        {
          "source": {
            "from": "record",
            "target": {
              "record": "wire",
              "id": "w1"
            },
            "fields": [
              "from",
              "to"
            ]
          },
          "revision": "5f1c"
        },
        {
          "source": {
            "from": "artifact",
            "artifact_id": "shape"
          },
          "revision": "5f1c"
        },
        {
          "source": {
            "from": "file",
            "path": "firmware/arm.ino"
          },
          "revision": "5f1c"
        }
      ],
      "command": "npm test",
      "version": "9f2c"
    }
  },
  {
    "event_id": "e39",
    "sequence": 39,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "problem.reported",
    "payload": {
      "problem": {
        "kind": "usage_limit",
        "message": "The plan's limit is used up. Try again at 14:00."
      },
      "retrying": true
    }
  },
  {
    "event_id": "e40",
    "sequence": 40,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "provider.ignored",
    "payload": {
      "provider": "codex",
      "name": "item/started",
      "reason": "other_session"
    }
  },
  {
    "event_id": "e41",
    "sequence": 41,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "kind": "provider.unknown",
    "payload": {
      "provider": "codex",
      "name": "thread/moved",
      "details": {
        "to": [
          1,
          null
        ]
      }
    }
  },
  {
    "event_id": "e42",
    "sequence": 42,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "drawing.added",
    "payload": {
      "drawing_id": "d0",
      "drawing": {
        "part_id": "lid",
        "shape": {
          "type": "outline"
        },
        "text": "Hits here",
        "tone": "problem"
      }
    }
  },
  {
    "event_id": "e43",
    "sequence": 43,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "drawing.added",
    "payload": {
      "drawing_id": "d1",
      "drawing": {
        "part_id": "lid",
        "shape": {
          "type": "circle",
          "at": [
            1.0,
            2.0,
            3.5
          ]
        },
        "tone": "problem"
      }
    }
  },
  {
    "event_id": "e44",
    "sequence": 44,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "drawing.added",
    "payload": {
      "drawing_id": "d2",
      "drawing": {
        "part_id": "lid",
        "shape": {
          "type": "measure",
          "from": [
            0.0,
            0.0,
            0.0
          ],
          "to": [
            0.0,
            40.0,
            0.0
          ]
        },
        "tone": "problem"
      }
    }
  },
  {
    "event_id": "e45",
    "sequence": 45,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "drawing.added",
    "payload": {
      "drawing_id": "d3",
      "drawing": {
        "part_id": "lid",
        "shape": {
          "type": "arrow",
          "from": [
            0.0,
            0.0,
            0.0
          ],
          "to": [
            1.0,
            0.0,
            0.0
          ]
        },
        "tone": "problem"
      }
    }
  },
  {
    "event_id": "e46",
    "sequence": 46,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "agent_id": "mara",
    "kind": "drawing.added",
    "payload": {
      "drawing_id": "d4",
      "drawing": {
        "part_id": "lid",
        "shape": {
          "type": "stroke",
          "points": [
            [
              0.0,
              0.0,
              0.0
            ],
            [
              1.0,
              1.0,
              0.0
            ]
          ]
        },
        "tone": "problem"
      }
    }
  }
];

export const batch: Batch = {
  "stream": {
    "stream": "project",
    "project_id": "desk-arm"
  },
  "events": [
    {
      "event_id": "e1",
      "sequence": 1,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "plan.updated",
      "payload": {
        "steps": [
          {
            "text": "Write the brief",
            "state": "now"
          }
        ]
      }
    },
    {
      "event_id": "e2",
      "sequence": 2,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "kind": "session.ready",
      "payload": {
        "provider": "codex",
        "resumed": false
      }
    },
    {
      "event_id": "e3",
      "sequence": 3,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "turn.started",
      "payload": {
        "prompt": "Make the lid 2 mm taller",
        "asked_by": {
          "who": "user"
        }
      }
    },
    {
      "event_id": "e4",
      "sequence": 4,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "reply.text",
      "payload": {
        "block": "b1",
        "first_piece": 0,
        "last_piece": 4,
        "text": "Done — the lid is 2 mm taller."
      }
    },
    {
      "event_id": "e5",
      "sequence": 5,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "tool.started",
      "payload": {
        "call": "call_1",
        "tool": "edit",
        "label": "Change lid height",
        "part_id": "lid"
      }
    },
    {
      "event_id": "e6",
      "sequence": 6,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "tool.renamed",
      "payload": {
        "call": "call_1",
        "label": "Edit parts/lid.json"
      }
    },
    {
      "event_id": "e7",
      "sequence": 7,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "tool.output",
      "payload": {
        "call": "call_1",
        "first_piece": 0,
        "last_piece": 0,
        "text": "ok\n"
      }
    },
    {
      "event_id": "e8",
      "sequence": 8,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "tool.ended",
      "payload": {
        "call": "call_1",
        "outcome": "completed",
        "summary": "Lid is 42 mm",
        "files": [
          {
            "path": "parts/lid.json"
          }
        ],
        "interrupted": false
      }
    },
    {
      "event_id": "e9",
      "sequence": 9,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "approval.requested",
      "payload": {
        "approval_id": "approval-1",
        "asked_by": "agent",
        "call": "call_1",
        "title": "Run npm install",
        "details": {
          "command": "npm install",
          "folder": "/work",
          "hosts": [],
          "raw": {
            "cwd": "/work"
          }
        },
        "choices": [
          "allow_once",
          "refuse"
        ]
      }
    },
    {
      "event_id": "e10",
      "sequence": 10,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "kind": "project.changed",
      "payload": {
        "by": {
          "who": "agent",
          "agent_id": "mara"
        },
        "changes": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "during": [
          "session-1"
        ]
      }
    },
    {
      "event_id": "e11",
      "sequence": 11,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "kind": "changes.set_aside",
      "payload": {
        "items": [
          {
            "id": "aside-1",
            "target": {
              "record": "brief"
            },
            "why": "goals"
          }
        ],
        "not_kept": 1,
        "during": [
          "session-1"
        ]
      }
    },
    {
      "event_id": "e12",
      "sequence": 12,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "approval.closed",
      "payload": {
        "approval_id": "approval-1",
        "asked_by": "agent",
        "outcome": "withdrawn",
        "interrupted": true
      }
    },
    {
      "event_id": "e13",
      "sequence": 13,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "turn.added",
      "payload": {
        "text": "And make it blue"
      }
    },
    {
      "event_id": "e14",
      "sequence": 14,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "model.picked",
      "payload": {
        "model": "gpt-6-luna",
        "effort": "low",
        "size": "quick"
      }
    },
    {
      "event_id": "e15",
      "sequence": 15,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "session_id": "s1",
      "turn_id": "turn-1",
      "kind": "turn.ended",
      "payload": {
        "outcome": "failed",
        "problem": {
          "kind": "usage_limit",
          "message": "The plan's limit is used up. Try again at 14:00."
        },
        "interrupted": false
      }
    },
    {
      "event_id": "e16",
      "sequence": 16,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "kind": "run.started",
      "payload": {
        "name": "Build the desk arm",
        "started_by": {
          "who": "user"
        }
      }
    },
    {
      "event_id": "e17",
      "sequence": 17,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "kind": "run.ended",
      "payload": {
        "outcome": "failed",
        "problem": {
          "kind": "other",
          "message": "openform was closed during this run."
        },
        "interrupted": true
      }
    },
    {
      "event_id": "e18",
      "sequence": 18,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "agent.joined",
      "payload": {
        "name": "Mara",
        "discipline": "mechanical",
        "tier": "discipline",
        "reports_to": "lead",
        "provider": "codex"
      }
    },
    {
      "event_id": "e19",
      "sequence": 19,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "attempt_id": "try-1",
      "agent_id": "mara",
      "kind": "attempt.started",
      "payload": {
        "title": "Clear the lid",
        "from": {
          "who": "agent",
          "agent_id": "lead"
        },
        "continues": "try-0"
      }
    },
    {
      "event_id": "e20",
      "sequence": 20,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "attempt_id": "try-1",
      "agent_id": "mara",
      "kind": "attempt.ended",
      "payload": {
        "state": "interrupted",
        "reason": "The program ended",
        "cost": {
          "state": "unknown",
          "reason": "The provider does not say"
        },
        "tokens": {
          "input": 1200
        }
      }
    },
    {
      "event_id": "e21",
      "sequence": 21,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "attempt_id": "try-1",
      "agent_id": "mara",
      "kind": "merge.finished",
      "payload": {
        "files": [],
        "changes": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ]
      }
    },
    {
      "event_id": "e22",
      "sequence": 22,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "attempt_id": "try-1",
      "agent_id": "mara",
      "kind": "merge.conflicted",
      "payload": {
        "id": "k1",
        "attempt_id": "try-1",
        "at": {
          "at": "record",
          "target": {
            "record": "requirement",
            "id": "r1"
          }
        },
        "base": {
          "side": "record",
          "now": {
            "record": {
              "record": "requirement",
              "value": {
                "id": "r1",
                "text": "Lifts 200 g",
                "priority": "must"
              }
            },
            "revision": "5f1c"
          }
        },
        "project": {
          "side": "record",
          "now": {
            "record": {
              "record": "requirement",
              "value": {
                "id": "r1",
                "text": "Lifts 200 g",
                "priority": "must"
              }
            },
            "revision": "5f1c"
          }
        },
        "attempt": {
          "side": "gone"
        }
      }
    },
    {
      "event_id": "e23",
      "sequence": 23,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "attempt_id": "try-1",
      "agent_id": "mara",
      "kind": "merge.resolved",
      "payload": {
        "conflict_id": "k1",
        "resolution": {
          "kept": "neither",
          "by": {
            "who": "user"
          }
        }
      }
    },
    {
      "event_id": "e24",
      "sequence": 24,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "kind": "task.state",
      "payload": {
        "state": "blocked",
        "reason": "Waiting for the servo's size",
        "waits_for": []
      }
    },
    {
      "event_id": "e25",
      "sequence": 25,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "message.public",
      "payload": {
        "text": "The lid clears now",
        "to": {
          "who": "user"
        }
      }
    },
    {
      "event_id": "e26",
      "sequence": 26,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "handoff.sent",
      "payload": {
        "to": "firmware",
        "artifact": {
          "artifact_id": "sketch",
          "version": 2
        },
        "summary": "Lid moved up 2 mm"
      }
    },
    {
      "event_id": "e27",
      "sequence": 27,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "cursor.pointed",
      "payload": {
        "part_id": "lid"
      }
    },
    {
      "event_id": "e28",
      "sequence": 28,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "cursor.left",
      "payload": {}
    },
    {
      "event_id": "e29",
      "sequence": 29,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "drawing.removed",
      "payload": {
        "drawing_ids": [
          "d1"
        ]
      }
    },
    {
      "event_id": "e30",
      "sequence": 30,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "kind": "artifact.published",
      "payload": {
        "artifact": {
          "artifact_id": "sketch",
          "version": 2
        }
      }
    },
    {
      "event_id": "e31",
      "sequence": 31,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "kind": "test.recorded",
      "payload": {
        "name": "Lid clearance",
        "passed": true,
        "evidence": "2.0 mm at 135°",
        "tested": [
          {
            "source": {
              "from": "record",
              "target": {
                "record": "wire",
                "id": "w1"
              },
              "fields": [
                "from",
                "to"
              ]
            },
            "revision": "5f1c"
          },
          {
            "source": {
              "from": "artifact",
              "artifact_id": "shape"
            },
            "revision": "5f1c"
          },
          {
            "source": {
              "from": "file",
              "path": "firmware/arm.ino"
            },
            "revision": "5f1c"
          }
        ],
        "command": "npm test",
        "version": "9f2c"
      }
    },
    {
      "event_id": "e32",
      "sequence": 32,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "drawing.added",
      "payload": {
        "drawing_id": "d0",
        "drawing": {
          "part_id": "lid",
          "shape": {
            "type": "outline"
          },
          "text": "Hits here",
          "tone": "problem"
        }
      }
    },
    {
      "event_id": "e33",
      "sequence": 33,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "drawing.added",
      "payload": {
        "drawing_id": "d1",
        "drawing": {
          "part_id": "lid",
          "shape": {
            "type": "circle",
            "at": [
              1.0,
              2.0,
              3.5
            ]
          },
          "tone": "problem"
        }
      }
    },
    {
      "event_id": "e34",
      "sequence": 34,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "drawing.added",
      "payload": {
        "drawing_id": "d2",
        "drawing": {
          "part_id": "lid",
          "shape": {
            "type": "measure",
            "from": [
              0.0,
              0.0,
              0.0
            ],
            "to": [
              0.0,
              40.0,
              0.0
            ]
          },
          "tone": "problem"
        }
      }
    },
    {
      "event_id": "e35",
      "sequence": 35,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "drawing.added",
      "payload": {
        "drawing_id": "d3",
        "drawing": {
          "part_id": "lid",
          "shape": {
            "type": "arrow",
            "from": [
              0.0,
              0.0,
              0.0
            ],
            "to": [
              1.0,
              0.0,
              0.0
            ]
          },
          "tone": "problem"
        }
      }
    },
    {
      "event_id": "e36",
      "sequence": 36,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "agent_id": "mara",
      "kind": "drawing.added",
      "payload": {
        "drawing_id": "d4",
        "drawing": {
          "part_id": "lid",
          "shape": {
            "type": "stroke",
            "points": [
              [
                0.0,
                0.0,
                0.0
              ],
              [
                1.0,
                1.0,
                0.0
              ]
            ]
          },
          "tone": "problem"
        }
      }
    }
  ],
  "previews": [
    {
      "session_id": "s1",
      "turn_id": "turn-1",
      "of": "thinking",
      "block": "b2",
      "piece": 0,
      "text": "Checking the"
    }
  ],
  "head": 36
};

export const requests: Request[] = [
  {
    "command_id": "c1",
    "command": "about"
  },
  {
    "command_id": "c2",
    "command": "create_project",
    "args": {
      "folder": "/work/Größe",
      "name": "Desk arm"
    }
  },
  {
    "command_id": "c3",
    "command": "create_example",
    "args": {
      "parent": "/work",
      "example": "waving-cat"
    }
  },
  {
    "command_id": "c4",
    "command": "open_project",
    "args": {
      "folder": "/work"
    }
  },
  {
    "command_id": "c5",
    "command": "change_project",
    "args": {
      "project_id": "desk-arm",
      "edits": [
        {
          "edit": "write",
          "record": {
            "record": "name",
            "value": "Desk arm"
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "brief",
            "value": "# Desk arm\n\nHolds a lamp – and *moves*.\n"
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "dossier",
            "value": {
              "tagline": "A small desk lamp arm",
              "summary": "Moves a light lamp over the desk.",
              "concepts": [
                {
                  "name": "Minimal",
                  "idea": "One joint and a straight arm.",
                  "sketch": ""
                }
              ],
              "areas": [
                {
                  "name": "Base",
                  "what": "Stands on the desk.",
                  "parts": [
                    "Base"
                  ],
                  "open": ""
                }
              ],
              "constraints": [
                "Under 30 €"
              ],
              "assumptions": [],
              "questions": [
                "How far must it turn?"
              ],
              "links": [
                {
                  "of": "Lifts 200 g",
                  "parts": [
                    "Arm"
                  ],
                  "also": [
                    "buy"
                  ]
                }
              ],
              "by": "the user"
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "part",
            "value": {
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "material",
            "value": {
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "requirement",
            "value": {
              "id": "r1",
              "text": "Lifts 200 g",
              "priority": "must"
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "task",
            "value": {
              "id": "t1",
              "title": "Clear the lid",
              "detail": "",
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "instance",
            "value": {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "joint",
            "value": {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "wire",
            "value": {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "friction",
            "value": {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "up",
            "value": [
              0.0,
              1.0,
              0.0
            ]
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "software",
            "value": false
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "simulation",
            "value": {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          }
        },
        {
          "edit": "write",
          "record": {
            "record": "artifact",
            "value": {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            }
          }
        },
        {
          "edit": "remove",
          "target": {
            "record": "task",
            "id": "t1"
          },
          "based_on": "5f1c"
        }
      ]
    }
  },
  {
    "command_id": "c6",
    "command": "read_records",
    "args": {
      "project_id": "desk-arm",
      "targets": [
        {
          "record": "name"
        },
        {
          "record": "brief"
        },
        {
          "record": "dossier"
        },
        {
          "record": "part",
          "id": "lid"
        },
        {
          "record": "material",
          "id": "al-6061"
        },
        {
          "record": "requirement",
          "id": "r1"
        },
        {
          "record": "task",
          "id": "t1"
        },
        {
          "record": "instance",
          "id": "lid-1"
        },
        {
          "record": "joint",
          "id": "j1"
        },
        {
          "record": "wire",
          "id": "w1"
        },
        {
          "record": "friction",
          "id": "f1"
        },
        {
          "record": "up"
        },
        {
          "record": "software"
        },
        {
          "record": "simulation",
          "id": "lift"
        },
        {
          "record": "artifact",
          "id": "sketch"
        }
      ]
    }
  },
  {
    "command_id": "c7",
    "command": "make_independent",
    "args": {
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c8",
    "command": "close_project",
    "args": {
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c9",
    "command": "read_events",
    "args": {
      "stream": {
        "stream": "app"
      },
      "after": 0
    }
  },
  {
    "command_id": "c10",
    "command": "read_skills",
    "args": {}
  },
  {
    "command_id": "c11",
    "command": "look_at_skill",
    "args": {
      "folder": "/home/me/skills/solder"
    }
  },
  {
    "command_id": "c12",
    "command": "read_skill",
    "args": {
      "name": "solder"
    }
  },
  {
    "command_id": "c13",
    "command": "keep_skill",
    "args": {
      "folder": "/home/me/skills/solder",
      "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c14",
    "command": "choose_skill",
    "args": {
      "project_id": "desk-arm",
      "name": "solder",
      "on": false
    }
  },
  {
    "command_id": "c15",
    "command": "remove_skill",
    "args": {
      "name": "solder"
    }
  },
  {
    "command_id": "c16",
    "command": "read_connections"
  },
  {
    "command_id": "c17",
    "command": "read_asking"
  },
  {
    "command_id": "c18",
    "command": "set_asking",
    "args": {
      "every_change": true
    }
  },
  {
    "command_id": "c19",
    "command": "check_connection",
    "args": {
      "provider": "codex",
      "ask_ai": true
    }
  },
  {
    "command_id": "c20",
    "command": "sign_in",
    "args": {
      "provider": "codex"
    }
  },
  {
    "command_id": "c21",
    "command": "sign_out",
    "args": {
      "provider": "grok"
    }
  },
  {
    "command_id": "c22",
    "command": "keep_key",
    "args": {
      "provider": "claude",
      "key": "not-a-key"
    }
  },
  {
    "command_id": "c23",
    "command": "forget_key",
    "args": {
      "provider": "claude"
    }
  },
  {
    "command_id": "c24",
    "command": "choose_connection",
    "args": {
      "provider": "codex",
      "choice": {
        "on": true,
        "pays": "plan",
        "accepts_plan_risk": false,
        "crew_on_plan": false
      }
    }
  },
  {
    "command_id": "c25",
    "command": "read_agent_list",
    "args": {
      "refresh": true
    }
  },
  {
    "command_id": "c26",
    "command": "describe_agent",
    "args": {
      "agent": {
        "from": "list",
        "id": "sample",
        "way": "npx"
      }
    }
  },
  {
    "command_id": "c27",
    "command": "add_agent",
    "args": {
      "agent": {
        "from": "program",
        "name": "My agent",
        "path": "/opt/my-agent",
        "args": [
          "acp"
        ]
      },
      "fingerprint": "abababababababababababababababababababababababababababababababab",
      "keys": [
        "SAMPLE_KEY"
      ]
    }
  },
  {
    "command_id": "c28",
    "command": "remove_agent",
    "args": {
      "provider": "other/my-agent"
    }
  },
  {
    "command_id": "c29",
    "command": "start_session",
    "args": {
      "project_id": "desk-arm",
      "provider": "codex",
      "run_id": "run-1"
    }
  },
  {
    "command_id": "c30",
    "command": "resume_session",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1"
    }
  },
  {
    "command_id": "c31",
    "command": "prompt",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1",
      "text": "Go"
    }
  },
  {
    "command_id": "c32",
    "command": "attach",
    "args": {
      "project_id": "desk-arm",
      "name": "board.png",
      "data": "aGk="
    }
  },
  {
    "command_id": "c33",
    "command": "add_to_turn",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1",
      "text": "Go"
    }
  },
  {
    "command_id": "c34",
    "command": "answer",
    "args": {
      "approval_id": "approval-1",
      "decision": "allow_for_run"
    }
  },
  {
    "command_id": "c35",
    "command": "stop",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1"
    }
  },
  {
    "command_id": "c36",
    "command": "start_run",
    "args": {
      "project_id": "desk-arm",
      "run": {
        "name": "Build the desk arm",
        "models": [
          {
            "models": [
              {
                "provider": "codex",
                "paid": "plan"
              },
              {
                "provider": "opencode",
                "model": "some/model",
                "paid": "key",
                "most_per_prompt": {
                  "millionths": 500000,
                  "currency": "USD"
                }
              }
            ]
          },
          {
            "discipline": "tester",
            "models": []
          }
        ],
        "budget": {
          "money": {
            "millionths": 5000000,
            "currency": "USD"
          }
        },
        "without_cap": false,
        "at_once": 2,
        "only": [
          "t1"
        ]
      }
    }
  },
  {
    "command_id": "c37",
    "command": "pause_run",
    "args": {
      "project_id": "desk-arm",
      "run_id": "run-1"
    }
  },
  {
    "command_id": "c38",
    "command": "resume_run",
    "args": {
      "project_id": "desk-arm",
      "run_id": "run-1"
    }
  },
  {
    "command_id": "c39",
    "command": "stop_run",
    "args": {
      "project_id": "desk-arm",
      "run_id": "run-1"
    }
  },
  {
    "command_id": "c40",
    "command": "read_run",
    "args": {
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c41",
    "command": "read_git",
    "args": {
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c42",
    "command": "keep_in_git",
    "args": {
      "project_id": "desk-arm",
      "on": true,
      "name": "Arm works"
    }
  },
  {
    "command_id": "c43",
    "command": "save_state",
    "args": {
      "project_id": "desk-arm",
      "message": "The first one that holds a cup",
      "branch": "main"
    }
  },
  {
    "command_id": "c44",
    "command": "read_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2"
    }
  },
  {
    "command_id": "c45",
    "command": "decide_task",
    "args": {
      "project_id": "desk-arm",
      "task_id": "t1",
      "choice": "restart"
    }
  },
  {
    "command_id": "c46",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "settle",
        "conflict_id": "k1",
        "answer": {
          "take": "project"
        }
      }
    }
  },
  {
    "command_id": "c47",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "settle",
        "conflict_id": "k1",
        "answer": {
          "take": "attempt"
        }
      }
    }
  },
  {
    "command_id": "c48",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "settle",
        "conflict_id": "k1",
        "answer": {
          "take": "both"
        }
      }
    }
  },
  {
    "command_id": "c49",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "settle",
        "conflict_id": "k1",
        "answer": {
          "take": "text",
          "value": "both lines"
        }
      }
    }
  },
  {
    "command_id": "c50",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "settle",
        "conflict_id": "k1",
        "answer": {
          "take": "record",
          "value": {
            "record": "requirement",
            "value": {
              "id": "r1",
              "text": "Lifts 200 g",
              "priority": "must"
            }
          }
        }
      }
    }
  },
  {
    "command_id": "c51",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "new_conditions",
        "seen": "5f8d"
      }
    }
  },
  {
    "command_id": "c52",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "confirm",
        "condition": {
          "text": "It looks right",
          "checked_by": {
            "by": "user"
          }
        },
        "seen": "5f8d",
        "note": "I tried it."
      }
    }
  },
  {
    "command_id": "c53",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "agree",
        "path": ".vscode/settings.json",
        "seen": "5f8d"
      }
    }
  },
  {
    "command_id": "c54",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "left_out",
        "path": ".env",
        "take": false
      }
    }
  },
  {
    "command_id": "c55",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "accept",
        "seen": "5f8d"
      }
    }
  },
  {
    "command_id": "c56",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "take_tasks",
        "seen": "5f8d",
        "tasks": [
          {
            "id": "t9",
            "title": "Print the lid",
            "detail": "2 mm thick.",
            "state": "queued",
            "waits_for": [
              "t1"
            ],
            "requirements": [
              "r1"
            ],
            "discipline": "mechanical",
            "done_when": [
              {
                "text": "It looks right",
                "checked_by": {
                  "by": "user"
                }
              }
            ]
          }
        ]
      }
    }
  },
  {
    "command_id": "c57",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "check_again"
      }
    }
  },
  {
    "command_id": "c58",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "send_back",
        "why": "The lid is missing.",
        "again": true
      }
    }
  },
  {
    "command_id": "c59",
    "command": "decide_work",
    "args": {
      "project_id": "desk-arm",
      "attempt_id": "try-2",
      "decision": {
        "decide": "put_back"
      }
    }
  }
];

export const replies: Reply[] = [
  {
    "command_id": "c1",
    "result": "done",
    "answer": {
      "answer": "done"
    }
  },
  {
    "command_id": "c2",
    "result": "done",
    "answer": {
      "answer": "about",
      "value": {
        "version": "0.1.0",
        "project_schema": 4,
        "event_schema": 1
      }
    }
  },
  {
    "command_id": "c3",
    "result": "done",
    "answer": {
      "answer": "project",
      "value": {
        "project": {
          "manifest": {
            "schema_version": 4,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z",
            "up": [
              0.0,
              1.0,
              0.0
            ]
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
          "dossier": {
            "tagline": "A small desk lamp arm",
            "summary": "Moves a light lamp over the desk.",
            "concepts": [
              {
                "name": "Minimal",
                "idea": "One joint and a straight arm.",
                "sketch": ""
              }
            ],
            "areas": [
              {
                "name": "Base",
                "what": "Stands on the desk.",
                "parts": [
                  "Base"
                ],
                "open": ""
              }
            ],
            "constraints": [
              "Under 30 €"
            ],
            "assumptions": [],
            "questions": [
              "How far must it turn?"
            ],
            "links": [
              {
                "of": "Lifts 200 g",
                "parts": [
                  "Arm"
                ],
                "also": [
                  "buy"
                ]
              }
            ],
            "by": "the user"
          },
          "parts": [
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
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
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "centre_of_gravity": {
                  "state": "known",
                  "at_mm": [
                    0.0,
                    1.5,
                    0.0
                  ],
                  "evidence": {
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                },
                "inertia": {
                  "state": "known",
                  "moments": [
                    1.0,
                    2.0,
                    3.0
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
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                }
              },
              "pins": [
                {
                  "id": "gnd",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "signal",
                  "label": "SIGNAL",
                  "role": "input",
                  "can": [],
                  "volts": {
                    "state": "known",
                    "number": 5.0,
                    "unit": "V",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "spare",
                  "label": "SPARE",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              ],
              "joined_pins": [
                [
                  "gnd",
                  "spare"
                ]
              ],
              "shared_limits": [
                {
                  "name": "Both",
                  "pins": [
                    "signal",
                    "spare"
                  ],
                  "max_amps": {
                    "state": "known",
                    "number": 0.2,
                    "unit": "A",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  }
                }
              ],
              "settings": {
                "address": {
                  "kind": "whole",
                  "value": 60
                },
                "common": {
                  "kind": "word",
                  "value": "anode"
                },
                "inverted": {
                  "kind": "yes",
                  "value": false
                },
                "resistance": {
                  "kind": "measured",
                  "value": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              },
              "surface": "own-6061",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "longest_gap": {
                    "state": "unknown",
                    "reason": "The maker gives no figure"
                  },
                  "dead_band": {
                    "state": "known",
                    "number": 5e-6,
                    "unit": "s",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "stall_strength": {
                      "state": "unknown",
                      "reason": "The maker gives no figure"
                    },
                    "free_speed": {
                      "state": "known",
                      "number": 600.0,
                      "unit": "deg/s",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "free_amps": {
                      "state": "known",
                      "number": 0.1,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "idle_amps": {
                      "state": "known",
                      "number": 0.01,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    }
                  }
                ],
                "inertia": {
                  "state": "unknown",
                  "reason": "The maker gives no figure"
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            },
            {
              "id": "own-6061",
              "name": "My aluminium",
              "family": "metal",
              "based_on": "al-6061",
              "properties": {}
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
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          ],
          "instances": [
            {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            },
            {
              "id": "shoulder",
              "part_id": "servo",
              "name": "Shoulder",
              "place": {
                "state": "known",
                "at_mm": [
                  0.0,
                  40.0,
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
              "id": "wrist",
              "part_id": "servo",
              "name": "Wrist",
              "place": {
                "state": "known",
                "at_mm": [
                  80.0,
                  40.0,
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
            }
          ],
          "joints": [
            {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            },
            {
              "id": "j2",
              "name": "Lid slide",
              "parent": "wrist",
              "child": "lid-1",
              "moves": {
                "motion": "slides",
                "axis": [
                  1.0,
                  0.0,
                  0.0
                ],
                "lowest": {
                  "state": "known",
                  "number": 0.0,
                  "unit": "mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "unknown",
                  "reason": "Not decided yet"
                },
                "friction": {
                  "state": "known",
                  "number": 0.2,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "to_start": {
                  "state": "known",
                  "number": 0.3,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          ],
          "wires": [
            {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          ],
          "friction": [
            {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          ],
          "simulations": [
            {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          ],
          "artifacts": [
            {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            },
            {
              "id": "build",
              "name": "Arm firmware",
              "kind": "firmware",
              "latest": {
                "version": 1,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "tool": {
                  "name": "arduino-cli",
                  "version": "1.5.1"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.hex",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ]
              }
            }
          ]
        },
        "revisions": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "folder": "/work",
        "access": {
          "mode": "read_write"
        },
        "notices": [
          {
            "notice": "save_finished"
          },
          {
            "notice": "upgraded",
            "from": 1,
            "to": 2,
            "backup": ".openform/backups/v1"
          },
          {
            "notice": "copied",
            "other": "/old"
          },
          {
            "notice": "moved",
            "from": "/old"
          },
          {
            "notice": "kept_aside",
            "file": "brief.md",
            "kept_at": ".openform/kept/1/brief.md"
          },
          {
            "notice": "copy_late",
            "file": "out/parts.csv",
            "why": "Another program is using it."
          },
          {
            "notice": "copy_check_failed",
            "why": "The list of projects could not be read."
          },
          {
            "notice": "history_repaired",
            "kept_at": "/data/history/projects/x/events-1.db",
            "saved": 1200,
            "lost": 3
          },
          {
            "notice": "work_interrupted"
          },
          {
            "notice": "set_aside",
            "count": 2,
            "not_kept": 1
          },
          {
            "notice": "not_in_git",
            "why": "A merge has begun in this Git repository and is not finished.",
            "next_step": "Finish it with the program that you use for Git, then try again."
          },
          {
            "notice": "history_failed",
            "why": "The disk is full, so the history could not be saved. Free some space on the disk, then try again."
          }
        ]
      }
    }
  },
  {
    "command_id": "c4",
    "result": "done",
    "answer": {
      "answer": "project",
      "value": {
        "project": {
          "manifest": {
            "schema_version": 4,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z",
            "up": [
              0.0,
              1.0,
              0.0
            ]
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
          "dossier": {
            "tagline": "A small desk lamp arm",
            "summary": "Moves a light lamp over the desk.",
            "concepts": [
              {
                "name": "Minimal",
                "idea": "One joint and a straight arm.",
                "sketch": ""
              }
            ],
            "areas": [
              {
                "name": "Base",
                "what": "Stands on the desk.",
                "parts": [
                  "Base"
                ],
                "open": ""
              }
            ],
            "constraints": [
              "Under 30 €"
            ],
            "assumptions": [],
            "questions": [
              "How far must it turn?"
            ],
            "links": [
              {
                "of": "Lifts 200 g",
                "parts": [
                  "Arm"
                ],
                "also": [
                  "buy"
                ]
              }
            ],
            "by": "the user"
          },
          "parts": [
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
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
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "centre_of_gravity": {
                  "state": "known",
                  "at_mm": [
                    0.0,
                    1.5,
                    0.0
                  ],
                  "evidence": {
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                },
                "inertia": {
                  "state": "known",
                  "moments": [
                    1.0,
                    2.0,
                    3.0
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
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                }
              },
              "pins": [
                {
                  "id": "gnd",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "signal",
                  "label": "SIGNAL",
                  "role": "input",
                  "can": [],
                  "volts": {
                    "state": "known",
                    "number": 5.0,
                    "unit": "V",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "spare",
                  "label": "SPARE",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              ],
              "joined_pins": [
                [
                  "gnd",
                  "spare"
                ]
              ],
              "shared_limits": [
                {
                  "name": "Both",
                  "pins": [
                    "signal",
                    "spare"
                  ],
                  "max_amps": {
                    "state": "known",
                    "number": 0.2,
                    "unit": "A",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  }
                }
              ],
              "settings": {
                "address": {
                  "kind": "whole",
                  "value": 60
                },
                "common": {
                  "kind": "word",
                  "value": "anode"
                },
                "inverted": {
                  "kind": "yes",
                  "value": false
                },
                "resistance": {
                  "kind": "measured",
                  "value": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              },
              "surface": "own-6061",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "longest_gap": {
                    "state": "unknown",
                    "reason": "The maker gives no figure"
                  },
                  "dead_band": {
                    "state": "known",
                    "number": 5e-6,
                    "unit": "s",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "stall_strength": {
                      "state": "unknown",
                      "reason": "The maker gives no figure"
                    },
                    "free_speed": {
                      "state": "known",
                      "number": 600.0,
                      "unit": "deg/s",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "free_amps": {
                      "state": "known",
                      "number": 0.1,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "idle_amps": {
                      "state": "known",
                      "number": 0.01,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    }
                  }
                ],
                "inertia": {
                  "state": "unknown",
                  "reason": "The maker gives no figure"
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            },
            {
              "id": "own-6061",
              "name": "My aluminium",
              "family": "metal",
              "based_on": "al-6061",
              "properties": {}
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
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          ],
          "instances": [
            {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            },
            {
              "id": "shoulder",
              "part_id": "servo",
              "name": "Shoulder",
              "place": {
                "state": "known",
                "at_mm": [
                  0.0,
                  40.0,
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
              "id": "wrist",
              "part_id": "servo",
              "name": "Wrist",
              "place": {
                "state": "known",
                "at_mm": [
                  80.0,
                  40.0,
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
            }
          ],
          "joints": [
            {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            },
            {
              "id": "j2",
              "name": "Lid slide",
              "parent": "wrist",
              "child": "lid-1",
              "moves": {
                "motion": "slides",
                "axis": [
                  1.0,
                  0.0,
                  0.0
                ],
                "lowest": {
                  "state": "known",
                  "number": 0.0,
                  "unit": "mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "unknown",
                  "reason": "Not decided yet"
                },
                "friction": {
                  "state": "known",
                  "number": 0.2,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "to_start": {
                  "state": "known",
                  "number": 0.3,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          ],
          "wires": [
            {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          ],
          "friction": [
            {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          ],
          "simulations": [
            {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          ],
          "artifacts": [
            {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            },
            {
              "id": "build",
              "name": "Arm firmware",
              "kind": "firmware",
              "latest": {
                "version": 1,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "tool": {
                  "name": "arduino-cli",
                  "version": "1.5.1"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.hex",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ]
              }
            }
          ]
        },
        "revisions": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "folder": "/work",
        "access": {
          "mode": "read_only",
          "why": {
            "reason": "open_elsewhere"
          }
        },
        "notices": [
          {
            "notice": "left_out",
            "file": "parts/x.json",
            "why": "Not understood"
          }
        ]
      }
    }
  },
  {
    "command_id": "c5",
    "result": "done",
    "answer": {
      "answer": "project",
      "value": {
        "project": {
          "manifest": {
            "schema_version": 4,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z",
            "up": [
              0.0,
              1.0,
              0.0
            ]
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
          "dossier": {
            "tagline": "A small desk lamp arm",
            "summary": "Moves a light lamp over the desk.",
            "concepts": [
              {
                "name": "Minimal",
                "idea": "One joint and a straight arm.",
                "sketch": ""
              }
            ],
            "areas": [
              {
                "name": "Base",
                "what": "Stands on the desk.",
                "parts": [
                  "Base"
                ],
                "open": ""
              }
            ],
            "constraints": [
              "Under 30 €"
            ],
            "assumptions": [],
            "questions": [
              "How far must it turn?"
            ],
            "links": [
              {
                "of": "Lifts 200 g",
                "parts": [
                  "Arm"
                ],
                "also": [
                  "buy"
                ]
              }
            ],
            "by": "the user"
          },
          "parts": [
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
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
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "centre_of_gravity": {
                  "state": "known",
                  "at_mm": [
                    0.0,
                    1.5,
                    0.0
                  ],
                  "evidence": {
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                },
                "inertia": {
                  "state": "known",
                  "moments": [
                    1.0,
                    2.0,
                    3.0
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
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                }
              },
              "pins": [
                {
                  "id": "gnd",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "signal",
                  "label": "SIGNAL",
                  "role": "input",
                  "can": [],
                  "volts": {
                    "state": "known",
                    "number": 5.0,
                    "unit": "V",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "spare",
                  "label": "SPARE",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              ],
              "joined_pins": [
                [
                  "gnd",
                  "spare"
                ]
              ],
              "shared_limits": [
                {
                  "name": "Both",
                  "pins": [
                    "signal",
                    "spare"
                  ],
                  "max_amps": {
                    "state": "known",
                    "number": 0.2,
                    "unit": "A",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  }
                }
              ],
              "settings": {
                "address": {
                  "kind": "whole",
                  "value": 60
                },
                "common": {
                  "kind": "word",
                  "value": "anode"
                },
                "inverted": {
                  "kind": "yes",
                  "value": false
                },
                "resistance": {
                  "kind": "measured",
                  "value": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              },
              "surface": "own-6061",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "longest_gap": {
                    "state": "unknown",
                    "reason": "The maker gives no figure"
                  },
                  "dead_band": {
                    "state": "known",
                    "number": 5e-6,
                    "unit": "s",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "stall_strength": {
                      "state": "unknown",
                      "reason": "The maker gives no figure"
                    },
                    "free_speed": {
                      "state": "known",
                      "number": 600.0,
                      "unit": "deg/s",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "free_amps": {
                      "state": "known",
                      "number": 0.1,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "idle_amps": {
                      "state": "known",
                      "number": 0.01,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    }
                  }
                ],
                "inertia": {
                  "state": "unknown",
                  "reason": "The maker gives no figure"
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            },
            {
              "id": "own-6061",
              "name": "My aluminium",
              "family": "metal",
              "based_on": "al-6061",
              "properties": {}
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
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          ],
          "instances": [
            {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            },
            {
              "id": "shoulder",
              "part_id": "servo",
              "name": "Shoulder",
              "place": {
                "state": "known",
                "at_mm": [
                  0.0,
                  40.0,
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
              "id": "wrist",
              "part_id": "servo",
              "name": "Wrist",
              "place": {
                "state": "known",
                "at_mm": [
                  80.0,
                  40.0,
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
            }
          ],
          "joints": [
            {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            },
            {
              "id": "j2",
              "name": "Lid slide",
              "parent": "wrist",
              "child": "lid-1",
              "moves": {
                "motion": "slides",
                "axis": [
                  1.0,
                  0.0,
                  0.0
                ],
                "lowest": {
                  "state": "known",
                  "number": 0.0,
                  "unit": "mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "unknown",
                  "reason": "Not decided yet"
                },
                "friction": {
                  "state": "known",
                  "number": 0.2,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "to_start": {
                  "state": "known",
                  "number": 0.3,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          ],
          "wires": [
            {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          ],
          "friction": [
            {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          ],
          "simulations": [
            {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          ],
          "artifacts": [
            {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            },
            {
              "id": "build",
              "name": "Arm firmware",
              "kind": "firmware",
              "latest": {
                "version": 1,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "tool": {
                  "name": "arduino-cli",
                  "version": "1.5.1"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.hex",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ]
              }
            }
          ]
        },
        "revisions": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "folder": "/work",
        "access": {
          "mode": "read_only",
          "why": {
            "reason": "newer_version",
            "found": 9,
            "known": 4
          }
        },
        "notices": []
      }
    }
  },
  {
    "command_id": "c6",
    "result": "done",
    "answer": {
      "answer": "project",
      "value": {
        "project": {
          "manifest": {
            "schema_version": 4,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z",
            "up": [
              0.0,
              1.0,
              0.0
            ]
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
          "dossier": {
            "tagline": "A small desk lamp arm",
            "summary": "Moves a light lamp over the desk.",
            "concepts": [
              {
                "name": "Minimal",
                "idea": "One joint and a straight arm.",
                "sketch": ""
              }
            ],
            "areas": [
              {
                "name": "Base",
                "what": "Stands on the desk.",
                "parts": [
                  "Base"
                ],
                "open": ""
              }
            ],
            "constraints": [
              "Under 30 €"
            ],
            "assumptions": [],
            "questions": [
              "How far must it turn?"
            ],
            "links": [
              {
                "of": "Lifts 200 g",
                "parts": [
                  "Arm"
                ],
                "also": [
                  "buy"
                ]
              }
            ],
            "by": "the user"
          },
          "parts": [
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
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
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "centre_of_gravity": {
                  "state": "known",
                  "at_mm": [
                    0.0,
                    1.5,
                    0.0
                  ],
                  "evidence": {
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                },
                "inertia": {
                  "state": "known",
                  "moments": [
                    1.0,
                    2.0,
                    3.0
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
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                }
              },
              "pins": [
                {
                  "id": "gnd",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "signal",
                  "label": "SIGNAL",
                  "role": "input",
                  "can": [],
                  "volts": {
                    "state": "known",
                    "number": 5.0,
                    "unit": "V",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "spare",
                  "label": "SPARE",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              ],
              "joined_pins": [
                [
                  "gnd",
                  "spare"
                ]
              ],
              "shared_limits": [
                {
                  "name": "Both",
                  "pins": [
                    "signal",
                    "spare"
                  ],
                  "max_amps": {
                    "state": "known",
                    "number": 0.2,
                    "unit": "A",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  }
                }
              ],
              "settings": {
                "address": {
                  "kind": "whole",
                  "value": 60
                },
                "common": {
                  "kind": "word",
                  "value": "anode"
                },
                "inverted": {
                  "kind": "yes",
                  "value": false
                },
                "resistance": {
                  "kind": "measured",
                  "value": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              },
              "surface": "own-6061",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "longest_gap": {
                    "state": "unknown",
                    "reason": "The maker gives no figure"
                  },
                  "dead_band": {
                    "state": "known",
                    "number": 5e-6,
                    "unit": "s",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "stall_strength": {
                      "state": "unknown",
                      "reason": "The maker gives no figure"
                    },
                    "free_speed": {
                      "state": "known",
                      "number": 600.0,
                      "unit": "deg/s",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "free_amps": {
                      "state": "known",
                      "number": 0.1,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "idle_amps": {
                      "state": "known",
                      "number": 0.01,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    }
                  }
                ],
                "inertia": {
                  "state": "unknown",
                  "reason": "The maker gives no figure"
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            },
            {
              "id": "own-6061",
              "name": "My aluminium",
              "family": "metal",
              "based_on": "al-6061",
              "properties": {}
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
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          ],
          "instances": [
            {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            },
            {
              "id": "shoulder",
              "part_id": "servo",
              "name": "Shoulder",
              "place": {
                "state": "known",
                "at_mm": [
                  0.0,
                  40.0,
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
              "id": "wrist",
              "part_id": "servo",
              "name": "Wrist",
              "place": {
                "state": "known",
                "at_mm": [
                  80.0,
                  40.0,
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
            }
          ],
          "joints": [
            {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            },
            {
              "id": "j2",
              "name": "Lid slide",
              "parent": "wrist",
              "child": "lid-1",
              "moves": {
                "motion": "slides",
                "axis": [
                  1.0,
                  0.0,
                  0.0
                ],
                "lowest": {
                  "state": "known",
                  "number": 0.0,
                  "unit": "mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "unknown",
                  "reason": "Not decided yet"
                },
                "friction": {
                  "state": "known",
                  "number": 0.2,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "to_start": {
                  "state": "known",
                  "number": 0.3,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          ],
          "wires": [
            {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          ],
          "friction": [
            {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          ],
          "simulations": [
            {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          ],
          "artifacts": [
            {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            },
            {
              "id": "build",
              "name": "Arm firmware",
              "kind": "firmware",
              "latest": {
                "version": 1,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "tool": {
                  "name": "arduino-cli",
                  "version": "1.5.1"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.hex",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ]
              }
            }
          ]
        },
        "revisions": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "folder": "/work",
        "access": {
          "mode": "read_only",
          "why": {
            "reason": "not_allowed"
          }
        },
        "notices": []
      }
    }
  },
  {
    "command_id": "c7",
    "result": "done",
    "answer": {
      "answer": "project",
      "value": {
        "project": {
          "manifest": {
            "schema_version": 4,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z",
            "up": [
              0.0,
              1.0,
              0.0
            ]
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
          "dossier": {
            "tagline": "A small desk lamp arm",
            "summary": "Moves a light lamp over the desk.",
            "concepts": [
              {
                "name": "Minimal",
                "idea": "One joint and a straight arm.",
                "sketch": ""
              }
            ],
            "areas": [
              {
                "name": "Base",
                "what": "Stands on the desk.",
                "parts": [
                  "Base"
                ],
                "open": ""
              }
            ],
            "constraints": [
              "Under 30 €"
            ],
            "assumptions": [],
            "questions": [
              "How far must it turn?"
            ],
            "links": [
              {
                "of": "Lifts 200 g",
                "parts": [
                  "Arm"
                ],
                "also": [
                  "buy"
                ]
              }
            ],
            "by": "the user"
          },
          "parts": [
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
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
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "centre_of_gravity": {
                  "state": "known",
                  "at_mm": [
                    0.0,
                    1.5,
                    0.0
                  ],
                  "evidence": {
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                },
                "inertia": {
                  "state": "known",
                  "moments": [
                    1.0,
                    2.0,
                    3.0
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
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                }
              },
              "pins": [
                {
                  "id": "gnd",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "signal",
                  "label": "SIGNAL",
                  "role": "input",
                  "can": [],
                  "volts": {
                    "state": "known",
                    "number": 5.0,
                    "unit": "V",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "spare",
                  "label": "SPARE",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              ],
              "joined_pins": [
                [
                  "gnd",
                  "spare"
                ]
              ],
              "shared_limits": [
                {
                  "name": "Both",
                  "pins": [
                    "signal",
                    "spare"
                  ],
                  "max_amps": {
                    "state": "known",
                    "number": 0.2,
                    "unit": "A",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  }
                }
              ],
              "settings": {
                "address": {
                  "kind": "whole",
                  "value": 60
                },
                "common": {
                  "kind": "word",
                  "value": "anode"
                },
                "inverted": {
                  "kind": "yes",
                  "value": false
                },
                "resistance": {
                  "kind": "measured",
                  "value": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              },
              "surface": "own-6061",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "longest_gap": {
                    "state": "unknown",
                    "reason": "The maker gives no figure"
                  },
                  "dead_band": {
                    "state": "known",
                    "number": 5e-6,
                    "unit": "s",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "stall_strength": {
                      "state": "unknown",
                      "reason": "The maker gives no figure"
                    },
                    "free_speed": {
                      "state": "known",
                      "number": 600.0,
                      "unit": "deg/s",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "free_amps": {
                      "state": "known",
                      "number": 0.1,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "idle_amps": {
                      "state": "known",
                      "number": 0.01,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    }
                  }
                ],
                "inertia": {
                  "state": "unknown",
                  "reason": "The maker gives no figure"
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            },
            {
              "id": "own-6061",
              "name": "My aluminium",
              "family": "metal",
              "based_on": "al-6061",
              "properties": {}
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
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          ],
          "instances": [
            {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            },
            {
              "id": "shoulder",
              "part_id": "servo",
              "name": "Shoulder",
              "place": {
                "state": "known",
                "at_mm": [
                  0.0,
                  40.0,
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
              "id": "wrist",
              "part_id": "servo",
              "name": "Wrist",
              "place": {
                "state": "known",
                "at_mm": [
                  80.0,
                  40.0,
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
            }
          ],
          "joints": [
            {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            },
            {
              "id": "j2",
              "name": "Lid slide",
              "parent": "wrist",
              "child": "lid-1",
              "moves": {
                "motion": "slides",
                "axis": [
                  1.0,
                  0.0,
                  0.0
                ],
                "lowest": {
                  "state": "known",
                  "number": 0.0,
                  "unit": "mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "unknown",
                  "reason": "Not decided yet"
                },
                "friction": {
                  "state": "known",
                  "number": 0.2,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "to_start": {
                  "state": "known",
                  "number": 0.3,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          ],
          "wires": [
            {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          ],
          "friction": [
            {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          ],
          "simulations": [
            {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          ],
          "artifacts": [
            {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            },
            {
              "id": "build",
              "name": "Arm firmware",
              "kind": "firmware",
              "latest": {
                "version": 1,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "tool": {
                  "name": "arduino-cli",
                  "version": "1.5.1"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.hex",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ]
              }
            }
          ]
        },
        "revisions": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "folder": "/work",
        "access": {
          "mode": "read_only",
          "why": {
            "reason": "unknown_field",
            "file": "parts/lid.json",
            "field": "colour"
          }
        },
        "notices": []
      }
    }
  },
  {
    "command_id": "c8",
    "result": "done",
    "answer": {
      "answer": "project",
      "value": {
        "project": {
          "manifest": {
            "schema_version": 4,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z",
            "up": [
              0.0,
              1.0,
              0.0
            ]
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
          "dossier": {
            "tagline": "A small desk lamp arm",
            "summary": "Moves a light lamp over the desk.",
            "concepts": [
              {
                "name": "Minimal",
                "idea": "One joint and a straight arm.",
                "sketch": ""
              }
            ],
            "areas": [
              {
                "name": "Base",
                "what": "Stands on the desk.",
                "parts": [
                  "Base"
                ],
                "open": ""
              }
            ],
            "constraints": [
              "Under 30 €"
            ],
            "assumptions": [],
            "questions": [
              "How far must it turn?"
            ],
            "links": [
              {
                "of": "Lifts 200 g",
                "parts": [
                  "Arm"
                ],
                "also": [
                  "buy"
                ]
              }
            ],
            "by": "the user"
          },
          "parts": [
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
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "centre": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  },
                  "volume_inertia": {
                    "state": "known",
                    "moments": [
                      20000.0,
                      20000.0,
                      30000.0
                    ],
                    "products": [
                      0.0,
                      0.0,
                      0.0
                    ],
                    "evidence": {
                      "supplied_by": "openform",
                      "obtained": "calculated",
                      "source": "openform's CAD engine",
                      "date": "2026-12-27",
                      "conditions": "23 °C"
                    }
                  }
                },
                "masses": [
                  {
                    "mass": {
                      "state": "known",
                      "number": 0.0027,
                      "unit": "kg",
                      "evidence": {
                        "supplied_by": "openform",
                        "obtained": "sliced",
                        "source": "Example datasheet",
                        "source_id": "slicer",
                        "as_printed": "2.70 g",
                        "date": "2026-12-27",
                        "conditions": "23 °C"
                      }
                    },
                    "made_for": "5f1c"
                  }
                ]
              },
              "pins": [],
              "joined_pins": [],
              "shared_limits": [],
              "settings": {}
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
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "centre_of_gravity": {
                  "state": "known",
                  "at_mm": [
                    0.0,
                    1.5,
                    0.0
                  ],
                  "evidence": {
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                },
                "inertia": {
                  "state": "known",
                  "moments": [
                    1.0,
                    2.0,
                    3.0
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
                    "supplied_by": "user",
                    "obtained": "measured",
                    "source": "Example datasheet",
                    "date": "2026-12-27",
                    "conditions": "23 °C"
                  }
                }
              },
              "pins": [
                {
                  "id": "gnd",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "signal",
                  "label": "SIGNAL",
                  "role": "input",
                  "can": [],
                  "volts": {
                    "state": "known",
                    "number": 5.0,
                    "unit": "V",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                },
                {
                  "id": "spare",
                  "label": "SPARE",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "max_amps": {
                    "state": "unknown",
                    "reason": "The datasheet does not give it"
                  },
                  "place": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              ],
              "joined_pins": [
                [
                  "gnd",
                  "spare"
                ]
              ],
              "shared_limits": [
                {
                  "name": "Both",
                  "pins": [
                    "signal",
                    "spare"
                  ],
                  "max_amps": {
                    "state": "known",
                    "number": 0.2,
                    "unit": "A",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  }
                }
              ],
              "settings": {
                "address": {
                  "kind": "whole",
                  "value": 60
                },
                "common": {
                  "kind": "word",
                  "value": "anode"
                },
                "inverted": {
                  "kind": "yes",
                  "value": false
                },
                "resistance": {
                  "kind": "measured",
                  "value": {
                    "state": "unknown",
                    "reason": "Not measured yet"
                  }
                }
              },
              "surface": "own-6061",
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                      "date": "2026-01-02",
                      "conditions": "23 °C"
                    }
                  },
                  "longest_gap": {
                    "state": "unknown",
                    "reason": "The maker gives no figure"
                  },
                  "dead_band": {
                    "state": "known",
                    "number": 5e-6,
                    "unit": "s",
                    "evidence": {
                      "supplied_by": "manufacturer",
                      "obtained": "datasheet",
                      "source": "Example datasheet",
                      "date": "2026-01-02",
                      "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "stall_strength": {
                      "state": "unknown",
                      "reason": "The maker gives no figure"
                    },
                    "free_speed": {
                      "state": "known",
                      "number": 600.0,
                      "unit": "deg/s",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "free_amps": {
                      "state": "known",
                      "number": 0.1,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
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
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "idle_amps": {
                      "state": "known",
                      "number": 0.01,
                      "unit": "A",
                      "evidence": {
                        "supplied_by": "manufacturer",
                        "obtained": "datasheet",
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    }
                  }
                ],
                "inertia": {
                  "state": "unknown",
                  "reason": "The maker gives no figure"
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
                        "source": "Example datasheet",
                        "date": "2026-01-02",
                        "conditions": "23 °C"
                      }
                    },
                    "moisture": 0.12
                  }
                ],
                "friction": [
                  {
                    "value": {
                      "state": "unknown",
                      "reason": "The source does not give it"
                    },
                    "direction": "along_layers"
                  }
                ]
              }
            },
            {
              "id": "own-6061",
              "name": "My aluminium",
              "family": "metal",
              "based_on": "al-6061",
              "properties": {}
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
              "state": "queued",
              "waits_for": [],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "The lid clears the arm by 1 mm",
                  "checked_by": {
                    "by": "command",
                    "program": "pnpm",
                    "arguments": [
                      "test"
                    ]
                  }
                },
                {
                  "text": "Someone else has looked",
                  "checked_by": {
                    "by": "reviewer"
                  }
                },
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ],
              "budget": {
                "money": {
                  "millionths": 1500000,
                  "currency": "USD"
                },
                "minutes": 30
              }
            }
          ],
          "instances": [
            {
              "id": "lid-1",
              "part_id": "lid",
              "name": "Lid",
              "place": {
                "state": "unknown",
                "reason": "Not placed yet"
              },
              "held": false
            },
            {
              "id": "shoulder",
              "part_id": "servo",
              "name": "Shoulder",
              "place": {
                "state": "known",
                "at_mm": [
                  0.0,
                  40.0,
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
              "id": "wrist",
              "part_id": "servo",
              "name": "Wrist",
              "place": {
                "state": "known",
                "at_mm": [
                  80.0,
                  40.0,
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
            }
          ],
          "joints": [
            {
              "id": "j1",
              "name": "Shoulder joint",
              "parent": "shoulder",
              "child": "wrist",
              "moves": {
                "motion": "turns",
                "about_mm": [
                  0.0,
                  40.0,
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
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "known",
                  "number": 150.0,
                  "unit": "deg",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "friction": {
                  "state": "unknown",
                  "reason": "Not measured yet"
                },
                "to_start": {
                  "state": "known",
                  "number": 3.0,
                  "unit": "N*mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              },
              "driven_by": {
                "motor": "shoulder",
                "ratio": -0.5,
                "offset": 90.0,
                "efficiency": {
                  "state": "known",
                  "number": 0.9,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            },
            {
              "id": "j2",
              "name": "Lid slide",
              "parent": "wrist",
              "child": "lid-1",
              "moves": {
                "motion": "slides",
                "axis": [
                  1.0,
                  0.0,
                  0.0
                ],
                "lowest": {
                  "state": "known",
                  "number": 0.0,
                  "unit": "mm",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "highest": {
                  "state": "unknown",
                  "reason": "Not decided yet"
                },
                "friction": {
                  "state": "known",
                  "number": 0.2,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                },
                "to_start": {
                  "state": "known",
                  "number": 0.3,
                  "unit": "N",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              }
            }
          ],
          "wires": [
            {
              "id": "w1",
              "from": {
                "instance_id": "shoulder",
                "pin_id": "gnd"
              },
              "to": {
                "instance_id": "wrist",
                "pin_id": "gnd"
              },
              "colour": "black"
            }
          ],
          "friction": [
            {
              "id": "f1",
              "materials": [
                "own-6061",
                "al-6061"
              ],
              "at_rest": [
                {
                  "state": "known",
                  "number": 1.05,
                  "unit": "1",
                  "evidence": {
                    "supplied_by": "manufacturer",
                    "obtained": "datasheet",
                    "source": "Example datasheet",
                    "date": "2026-01-02",
                    "conditions": "23 °C"
                  }
                }
              ],
              "sliding": []
            }
          ],
          "simulations": [
            {
              "id": "lift",
              "name": "Lift",
              "boards": [
                {
                  "instance_id": "shoulder",
                  "firmware": {
                    "artifact_id": "build",
                    "version": 1
                  }
                }
              ],
              "start": [
                {
                  "joint_id": "j1",
                  "position": 10.0
                }
              ],
              "up": [
                0.0,
                0.0,
                -1.0
              ],
              "contact": "is_reported",
              "inputs": [
                {
                  "at_seconds": 0.5,
                  "input": {
                    "input": "press",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.0,
                  "input": {
                    "input": "let_go",
                    "instance_id": "wrist"
                  }
                },
                {
                  "at_seconds": 1.5,
                  "input": {
                    "input": "dial",
                    "instance_id": "wrist",
                    "share": 0.5
                  }
                },
                {
                  "at_seconds": 2.0,
                  "input": {
                    "input": "move_joint",
                    "joint": {
                      "joint_id": "j2",
                      "position": 4.0
                    }
                  }
                },
                {
                  "at_seconds": 2.5,
                  "input": {
                    "input": "serial",
                    "instance_id": "shoulder",
                    "text": "go"
                  }
                }
              ],
              "seconds": 5.0,
              "checks": [
                {
                  "requirement_id": "r1",
                  "at_seconds": 1.0,
                  "instance_id": "shoulder",
                  "field": "lit",
                  "equals": "yes"
                }
              ]
            }
          ],
          "artifacts": [
            {
              "id": "sketch",
              "name": "Arm sketch",
              "kind": "sketch",
              "about": {
                "record": "part",
                "id": "servo"
              },
              "latest": {
                "version": 2,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.ino",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ],
                "restored_from": 1,
                "follows": "5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f"
              }
            },
            {
              "id": "build",
              "name": "Arm firmware",
              "kind": "firmware",
              "latest": {
                "version": 1,
                "made_at": "2026-12-27T04:00:00Z",
                "made_by": {
                  "who": "user"
                },
                "tool": {
                  "name": "arduino-cli",
                  "version": "1.5.1"
                },
                "sources": [
                  {
                    "source": {
                      "from": "record",
                      "target": {
                        "record": "wire",
                        "id": "w1"
                      },
                      "fields": [
                        "from",
                        "to"
                      ]
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "artifact",
                      "artifact_id": "shape"
                    },
                    "revision": "5f1c"
                  },
                  {
                    "source": {
                      "from": "file",
                      "path": "firmware/arm.ino"
                    },
                    "revision": "5f1c"
                  }
                ],
                "files": [
                  {
                    "path": "firmware/arm.hex",
                    "bytes": 12,
                    "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                  }
                ]
              }
            }
          ]
        },
        "revisions": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "folder": "/work",
        "access": {
          "mode": "read_only",
          "why": {
            "reason": "unfinished",
            "file": "parts/lid.json",
            "why": "Access is denied."
          }
        },
        "notices": []
      }
    }
  },
  {
    "command_id": "c9",
    "result": "done",
    "answer": {
      "answer": "changed",
      "value": {
        "changes": [
          {
            "target": {
              "record": "part",
              "id": "lid"
            },
            "revision": "5f1c"
          },
          {
            "target": {
              "record": "brief"
            }
          }
        ],
        "outside": [],
        "notices": [
          {
            "notice": "save_finished"
          }
        ]
      }
    }
  },
  {
    "command_id": "c10",
    "result": "done",
    "answer": {
      "answer": "records",
      "value": {
        "records": [
          {
            "record": {
              "record": "requirement",
              "value": {
                "id": "r1",
                "text": "Lifts 200 g",
                "priority": "must"
              }
            },
            "revision": "5f1c"
          }
        ],
        "notices": []
      }
    }
  },
  {
    "command_id": "c11",
    "result": "done",
    "answer": {
      "answer": "events",
      "value": {
        "stream": {
          "stream": "project",
          "project_id": "desk-arm"
        },
        "events": [
          {
            "event_id": "e1",
            "sequence": 1,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "plan.updated",
            "payload": {
              "steps": [
                {
                  "text": "Write the brief",
                  "state": "now"
                }
              ]
            }
          },
          {
            "event_id": "e2",
            "sequence": 2,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "kind": "session.ready",
            "payload": {
              "provider": "codex",
              "resumed": false
            }
          },
          {
            "event_id": "e3",
            "sequence": 3,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "turn.started",
            "payload": {
              "prompt": "Make the lid 2 mm taller",
              "asked_by": {
                "who": "user"
              }
            }
          },
          {
            "event_id": "e4",
            "sequence": 4,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "reply.text",
            "payload": {
              "block": "b1",
              "first_piece": 0,
              "last_piece": 4,
              "text": "Done — the lid is 2 mm taller."
            }
          },
          {
            "event_id": "e5",
            "sequence": 5,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "tool.started",
            "payload": {
              "call": "call_1",
              "tool": "edit",
              "label": "Change lid height",
              "part_id": "lid"
            }
          },
          {
            "event_id": "e6",
            "sequence": 6,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "tool.renamed",
            "payload": {
              "call": "call_1",
              "label": "Edit parts/lid.json"
            }
          },
          {
            "event_id": "e7",
            "sequence": 7,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "tool.output",
            "payload": {
              "call": "call_1",
              "first_piece": 0,
              "last_piece": 0,
              "text": "ok\n"
            }
          },
          {
            "event_id": "e8",
            "sequence": 8,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "tool.ended",
            "payload": {
              "call": "call_1",
              "outcome": "completed",
              "summary": "Lid is 42 mm",
              "files": [
                {
                  "path": "parts/lid.json"
                }
              ],
              "interrupted": false
            }
          },
          {
            "event_id": "e9",
            "sequence": 9,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "approval.requested",
            "payload": {
              "approval_id": "approval-1",
              "asked_by": "agent",
              "call": "call_1",
              "title": "Run npm install",
              "details": {
                "command": "npm install",
                "folder": "/work",
                "hosts": [],
                "raw": {
                  "cwd": "/work"
                }
              },
              "choices": [
                "allow_once",
                "refuse"
              ]
            }
          },
          {
            "event_id": "e10",
            "sequence": 10,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "kind": "project.changed",
            "payload": {
              "by": {
                "who": "agent",
                "agent_id": "mara"
              },
              "changes": [
                {
                  "target": {
                    "record": "part",
                    "id": "lid"
                  },
                  "revision": "5f1c"
                },
                {
                  "target": {
                    "record": "brief"
                  }
                }
              ],
              "during": [
                "session-1"
              ]
            }
          },
          {
            "event_id": "e11",
            "sequence": 11,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "kind": "changes.set_aside",
            "payload": {
              "items": [
                {
                  "id": "aside-1",
                  "target": {
                    "record": "brief"
                  },
                  "why": "goals"
                }
              ],
              "not_kept": 1,
              "during": [
                "session-1"
              ]
            }
          },
          {
            "event_id": "e12",
            "sequence": 12,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "approval.closed",
            "payload": {
              "approval_id": "approval-1",
              "asked_by": "agent",
              "outcome": "withdrawn",
              "interrupted": true
            }
          },
          {
            "event_id": "e13",
            "sequence": 13,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "turn.added",
            "payload": {
              "text": "And make it blue"
            }
          },
          {
            "event_id": "e14",
            "sequence": 14,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "model.picked",
            "payload": {
              "model": "gpt-6-luna",
              "effort": "low",
              "size": "quick"
            }
          },
          {
            "event_id": "e15",
            "sequence": 15,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "session_id": "s1",
            "turn_id": "turn-1",
            "kind": "turn.ended",
            "payload": {
              "outcome": "failed",
              "problem": {
                "kind": "usage_limit",
                "message": "The plan's limit is used up. Try again at 14:00."
              },
              "interrupted": false
            }
          },
          {
            "event_id": "e16",
            "sequence": 16,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "kind": "run.started",
            "payload": {
              "name": "Build the desk arm",
              "started_by": {
                "who": "user"
              }
            }
          },
          {
            "event_id": "e17",
            "sequence": 17,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "kind": "run.ended",
            "payload": {
              "outcome": "failed",
              "problem": {
                "kind": "other",
                "message": "openform was closed during this run."
              },
              "interrupted": true
            }
          },
          {
            "event_id": "e18",
            "sequence": 18,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "agent.joined",
            "payload": {
              "name": "Mara",
              "discipline": "mechanical",
              "tier": "discipline",
              "reports_to": "lead",
              "provider": "codex"
            }
          },
          {
            "event_id": "e19",
            "sequence": 19,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "attempt_id": "try-1",
            "agent_id": "mara",
            "kind": "attempt.started",
            "payload": {
              "title": "Clear the lid",
              "from": {
                "who": "agent",
                "agent_id": "lead"
              },
              "continues": "try-0"
            }
          },
          {
            "event_id": "e20",
            "sequence": 20,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "attempt_id": "try-1",
            "agent_id": "mara",
            "kind": "attempt.ended",
            "payload": {
              "state": "interrupted",
              "reason": "The program ended",
              "cost": {
                "state": "unknown",
                "reason": "The provider does not say"
              },
              "tokens": {
                "input": 1200
              }
            }
          },
          {
            "event_id": "e21",
            "sequence": 21,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "attempt_id": "try-1",
            "agent_id": "mara",
            "kind": "merge.finished",
            "payload": {
              "files": [],
              "changes": [
                {
                  "target": {
                    "record": "part",
                    "id": "lid"
                  },
                  "revision": "5f1c"
                },
                {
                  "target": {
                    "record": "brief"
                  }
                }
              ]
            }
          },
          {
            "event_id": "e22",
            "sequence": 22,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "attempt_id": "try-1",
            "agent_id": "mara",
            "kind": "merge.conflicted",
            "payload": {
              "id": "k1",
              "attempt_id": "try-1",
              "at": {
                "at": "record",
                "target": {
                  "record": "requirement",
                  "id": "r1"
                }
              },
              "base": {
                "side": "record",
                "now": {
                  "record": {
                    "record": "requirement",
                    "value": {
                      "id": "r1",
                      "text": "Lifts 200 g",
                      "priority": "must"
                    }
                  },
                  "revision": "5f1c"
                }
              },
              "project": {
                "side": "record",
                "now": {
                  "record": {
                    "record": "requirement",
                    "value": {
                      "id": "r1",
                      "text": "Lifts 200 g",
                      "priority": "must"
                    }
                  },
                  "revision": "5f1c"
                }
              },
              "attempt": {
                "side": "gone"
              }
            }
          },
          {
            "event_id": "e23",
            "sequence": 23,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "attempt_id": "try-1",
            "agent_id": "mara",
            "kind": "merge.resolved",
            "payload": {
              "conflict_id": "k1",
              "resolution": {
                "kept": "neither",
                "by": {
                  "who": "user"
                }
              }
            }
          },
          {
            "event_id": "e24",
            "sequence": 24,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "kind": "task.state",
            "payload": {
              "state": "blocked",
              "reason": "Waiting for the servo's size",
              "waits_for": []
            }
          },
          {
            "event_id": "e25",
            "sequence": 25,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "message.public",
            "payload": {
              "text": "The lid clears now",
              "to": {
                "who": "user"
              }
            }
          },
          {
            "event_id": "e26",
            "sequence": 26,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "handoff.sent",
            "payload": {
              "to": "firmware",
              "artifact": {
                "artifact_id": "sketch",
                "version": 2
              },
              "summary": "Lid moved up 2 mm"
            }
          },
          {
            "event_id": "e27",
            "sequence": 27,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "cursor.pointed",
            "payload": {
              "part_id": "lid"
            }
          },
          {
            "event_id": "e28",
            "sequence": 28,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "cursor.left",
            "payload": {}
          },
          {
            "event_id": "e29",
            "sequence": 29,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "drawing.removed",
            "payload": {
              "drawing_ids": [
                "d1"
              ]
            }
          },
          {
            "event_id": "e30",
            "sequence": 30,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "kind": "artifact.published",
            "payload": {
              "artifact": {
                "artifact_id": "sketch",
                "version": 2
              }
            }
          },
          {
            "event_id": "e31",
            "sequence": 31,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "kind": "test.recorded",
            "payload": {
              "name": "Lid clearance",
              "passed": true,
              "evidence": "2.0 mm at 135°",
              "tested": [
                {
                  "source": {
                    "from": "record",
                    "target": {
                      "record": "wire",
                      "id": "w1"
                    },
                    "fields": [
                      "from",
                      "to"
                    ]
                  },
                  "revision": "5f1c"
                },
                {
                  "source": {
                    "from": "artifact",
                    "artifact_id": "shape"
                  },
                  "revision": "5f1c"
                },
                {
                  "source": {
                    "from": "file",
                    "path": "firmware/arm.ino"
                  },
                  "revision": "5f1c"
                }
              ],
              "command": "npm test",
              "version": "9f2c"
            }
          },
          {
            "event_id": "e32",
            "sequence": 32,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "drawing.added",
            "payload": {
              "drawing_id": "d0",
              "drawing": {
                "part_id": "lid",
                "shape": {
                  "type": "outline"
                },
                "text": "Hits here",
                "tone": "problem"
              }
            }
          },
          {
            "event_id": "e33",
            "sequence": 33,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "drawing.added",
            "payload": {
              "drawing_id": "d1",
              "drawing": {
                "part_id": "lid",
                "shape": {
                  "type": "circle",
                  "at": [
                    1.0,
                    2.0,
                    3.5
                  ]
                },
                "tone": "problem"
              }
            }
          },
          {
            "event_id": "e34",
            "sequence": 34,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "drawing.added",
            "payload": {
              "drawing_id": "d2",
              "drawing": {
                "part_id": "lid",
                "shape": {
                  "type": "measure",
                  "from": [
                    0.0,
                    0.0,
                    0.0
                  ],
                  "to": [
                    0.0,
                    40.0,
                    0.0
                  ]
                },
                "tone": "problem"
              }
            }
          },
          {
            "event_id": "e35",
            "sequence": 35,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "drawing.added",
            "payload": {
              "drawing_id": "d3",
              "drawing": {
                "part_id": "lid",
                "shape": {
                  "type": "arrow",
                  "from": [
                    0.0,
                    0.0,
                    0.0
                  ],
                  "to": [
                    1.0,
                    0.0,
                    0.0
                  ]
                },
                "tone": "problem"
              }
            }
          },
          {
            "event_id": "e36",
            "sequence": 36,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "agent_id": "mara",
            "kind": "drawing.added",
            "payload": {
              "drawing_id": "d4",
              "drawing": {
                "part_id": "lid",
                "shape": {
                  "type": "stroke",
                  "points": [
                    [
                      0.0,
                      0.0,
                      0.0
                    ],
                    [
                      1.0,
                      1.0,
                      0.0
                    ]
                  ]
                },
                "tone": "problem"
              }
            }
          }
        ],
        "previews": [
          {
            "session_id": "s1",
            "turn_id": "turn-1",
            "of": "thinking",
            "block": "b2",
            "piece": 0,
            "text": "Checking the"
          }
        ],
        "head": 36
      }
    }
  },
  {
    "command_id": "c12",
    "result": "done",
    "answer": {
      "answer": "session",
      "value": "s1"
    }
  },
  {
    "command_id": "c13",
    "result": "done",
    "answer": {
      "answer": "turn",
      "value": "turn-1"
    }
  },
  {
    "command_id": "c14",
    "result": "done",
    "answer": {
      "answer": "attached",
      "value": "attachments/board.png"
    }
  },
  {
    "command_id": "c15",
    "result": "done",
    "answer": {
      "answer": "connections",
      "value": [
        {
          "provider": "codex",
          "title": "Codex",
          "state": "ready",
          "connected": true,
          "check": {
            "at": "1970-01-01T00:00:00Z",
            "version": "0.180.0",
            "tested": true,
            "account": "signed_in",
            "reply": "ready"
          },
          "key_since": "1970-01-01T00:00:00Z",
          "gets": [
            "codex"
          ],
          "choice": {
            "on": true,
            "pays": "plan",
            "accepts_plan_risk": false,
            "crew_on_plan": false
          },
          "models": [
            {
              "id": "gpt-6-luna",
              "name": "GPT-6 Luna",
              "on": true
            }
          ],
          "usage": {
            "provider": "codex",
            "plan": "plus",
            "windows": [
              {
                "name": "5 hours",
                "used_percent": 42,
                "resets": "1970-01-01T00:00:00Z"
              }
            ]
          },
          "facts": {
            "needs": "An account",
            "costs": "Counts towards your plan",
            "data": "The provider gets your prompts",
            "links": [
              "https://example.com/terms"
            ],
            "at_start": "It can change the project's parts and goals.",
            "terms_read": "2026-12-27",
            "asks_who_pays": true,
            "plan_warning": "It is not certain that this is allowed",
            "takes_key": false,
            "keeps_key": false,
            "crew_warning": "The risk is yours",
            "can_sign_in": true,
            "sign_in": "The browser opens",
            "can_sign_out": false,
            "sign_out": "Sign out in the program itself"
          }
        },
        {
          "provider": "codex",
          "title": "Codex",
          "state": "off",
          "connected": true,
          "says": "You turned it off",
          "busy": "signing_in",
          "gets": [
            "codex"
          ],
          "choice": {
            "on": false,
            "accepts_plan_risk": false,
            "crew_on_plan": false
          },
          "models": [
            {
              "id": "gpt-6-luna",
              "name": "GPT-6 Luna",
              "on": true
            }
          ],
          "usage": {
            "provider": "codex",
            "plan": "plus",
            "windows": [
              {
                "name": "5 hours",
                "used_percent": 42,
                "resets": "1970-01-01T00:00:00Z"
              }
            ]
          },
          "facts": {
            "needs": "An account",
            "costs": "Counts towards your plan",
            "data": "The provider gets your prompts",
            "links": [
              "https://example.com/terms"
            ],
            "at_start": "It can change the project's parts and goals.",
            "asks_who_pays": true,
            "takes_key": false,
            "keeps_key": false,
            "can_sign_in": true,
            "sign_in": "The browser opens",
            "can_sign_out": false,
            "sign_out": "Sign out in the program itself"
          }
        }
      ]
    }
  },
  {
    "command_id": "c16",
    "result": "done",
    "answer": {
      "answer": "agent_list",
      "value": {
        "source": "https://example.com/agents.json",
        "agents": [],
        "left_out": []
      }
    }
  },
  {
    "command_id": "c17",
    "result": "done",
    "answer": {
      "answer": "agent_list",
      "value": {
        "source": "https://example.com/agents.json",
        "fetched": "2026-12-27T04:00:00Z",
        "agents": [
          {
            "id": "sample",
            "name": "Sample",
            "version": "1.2.3",
            "about": "Does things.",
            "publishers": [
              "Some One"
            ],
            "licence": "MIT",
            "licence_page": "https://example.com/licence",
            "ways": [
              "archive",
              "uvx"
            ],
            "added": true
          }
        ],
        "left_out": [
          "other: it is there twice"
        ]
      }
    }
  },
  {
    "command_id": "c18",
    "result": "done",
    "answer": {
      "answer": "agent",
      "value": {
        "fingerprint": "abababababababababababababababababababababababababababababababab",
        "provider": "other/sample",
        "name": "Sample",
        "version": "1.2.3",
        "publishers": [
          "Some One"
        ],
        "licence": "MIT",
        "download": "https://example.com/sample.zip",
        "command": [
          "sample",
          "acp"
        ],
        "settings": {
          "SAMPLE_UPDATES": "off"
        },
        "sha256": "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
        "warnings": [
          "openform has not tried it."
        ],
        "changes": [
          "The version was 1.2.2, and is now 1.2.3."
        ],
        "cannot_add": "It comes as an archive."
      }
    }
  },
  {
    "command_id": "c19",
    "result": "done",
    "answer": {
      "answer": "git",
      "value": {
        "kept": {
          "how": "by_openform",
          "on": true,
          "name": "openform"
        },
        "newest": {
          "id": "9a1f0c5d2be7a6c4d1e3f5a7b9c0d2e4f6a8b0c2",
          "subject": "Lid: height 60 to 80 mm",
          "at": "1970-01-01T00:00:00Z"
        },
        "left_out": [
          {
            "path": "notes/.env",
            "why": "It looks like a password or a key."
          }
        ]
      }
    }
  },
  {
    "command_id": "c20",
    "result": "done",
    "answer": {
      "answer": "git",
      "value": {
        "kept": {
          "how": "cannot",
          "trouble": {
            "message": "The history is somewhere else.",
            "next_step": "Commit with the program that you use for Git."
          }
        },
        "left_out": [],
        "trouble": {
          "message": "Another program is working on this Git repository.",
          "next_step": "Wait until it is done, then try again."
        }
      }
    }
  },
  {
    "command_id": "c21",
    "result": "done",
    "answer": {
      "answer": "skills",
      "value": {
        "kept": [
          {
            "name": "solder",
            "description": "How we solder",
            "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
            "folder": "/home/me/skills/solder",
            "kept_at": "1970-01-01T00:00:00Z",
            "on": true
          }
        ],
        "found": [
          {
            "name": "cases",
            "folder": "/work/pad/.agents/skills/cases",
            "in_project": true
          }
        ]
      }
    }
  },
  {
    "command_id": "c22",
    "result": "done",
    "answer": {
      "answer": "skill",
      "value": {
        "folder": "/home/me/skills/solder",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
        "skill": {
          "name": "solder",
          "description": "How we solder",
          "licence": "MIT",
          "allowed_tools": "Bash",
          "files": [
            {
              "path": "SKILL.md",
              "text": "Use 350 degrees."
            }
          ],
          "left_out": [
            {
              "path": "iron.png",
              "why": "is not text"
            }
          ]
        },
        "notes": [
          {
            "kind": "web_address",
            "path": "SKILL.md",
            "line": 7,
            "text": "https://example.com"
          }
        ],
        "more_notes": [
          {
            "kind": "web_address",
            "count": 3
          }
        ],
        "kept": {
          "folder": "/home/me/skills/solder",
          "on_in": [
            "pad"
          ]
        }
      }
    }
  },
  {
    "command_id": "c23",
    "result": "done",
    "answer": {
      "answer": "run",
      "value": null
    }
  },
  {
    "command_id": "c24",
    "result": "done",
    "answer": {
      "answer": "removed",
      "value": null
    }
  },
  {
    "command_id": "c25",
    "result": "done",
    "answer": {
      "answer": "removed",
      "value": "Look in the keychain"
    }
  },
  {
    "command_id": "c26",
    "result": "done",
    "answer": {
      "answer": "run",
      "value": {
        "run_id": "run-1",
        "state": "paused",
        "budget": {},
        "used": {
          "money": [
            {
              "millionths": 1250000,
              "currency": "USD"
            }
          ],
          "tokens": 48000,
          "prompts": 4,
          "cost_unknown": 1
        }
      }
    }
  },
  {
    "command_id": "c27",
    "result": "done",
    "answer": {
      "answer": "work",
      "value": {
        "attempt": {
          "id": "try-0",
          "run_id": "run-1",
          "task_id": "t1",
          "agent_id": "mara",
          "state": "interrupted",
          "prompt_sent": true,
          "started_at": "2026-12-27T04:00:00Z",
          "ended_at": "2026-12-27T04:10:00Z"
        },
        "changes": []
      }
    }
  },
  {
    "command_id": "c28",
    "result": "done",
    "answer": {
      "answer": "work",
      "value": {
        "attempt": {
          "id": "try-2",
          "run_id": "run-1",
          "task_id": "t1",
          "agent_id": "mara",
          "helps": "try-1",
          "state": "submitted",
          "prompt_sent": true,
          "started_at": "2026-12-27T04:00:00Z"
        },
        "changes": [
          {
            "path": "notes.txt",
            "diff": "+one line\n"
          }
        ],
        "open": {
          "seen": "5f8d",
          "conflicts": [],
          "conditions": [
            {
              "condition": {
                "text": "It looks right",
                "checked_by": {
                  "by": "user"
                }
              },
              "met": false
            },
            {
              "condition": {
                "text": "It looks right",
                "checked_by": {
                  "by": "user"
                }
              },
              "met": true,
              "evidence": "I tried it."
            }
          ],
          "conditions_before": [
            {
              "text": "It looks right",
              "checked_by": {
                "by": "user"
              }
            }
          ],
          "obeyed": [
            {
              "path": ".vscode/settings.json",
              "why": "VS Code reads there what to run.",
              "change": {
                "path": ".vscode/settings.json",
                "diff": "+one line\n"
              }
            }
          ],
          "steers": [
            "AGENTS.md"
          ],
          "left_out": [
            {
              "path": ".env",
              "why": "It looks like a password or a key.",
              "can_take": true
            }
          ],
          "proposed": [],
          "changed_nothing": false
        }
      }
    }
  },
  {
    "command_id": "c29",
    "result": "done",
    "answer": {
      "answer": "work",
      "value": {
        "attempt": {
          "id": "try-2",
          "run_id": "run-1",
          "task_id": "t1",
          "agent_id": "mara",
          "helps": "try-1",
          "state": "submitted",
          "prompt_sent": true,
          "started_at": "2026-12-27T04:00:00Z"
        },
        "changes": [],
        "open": {
          "conflicts": [
            {
              "id": "k1",
              "attempt_id": "try-1",
              "at": {
                "at": "record",
                "target": {
                  "record": "requirement",
                  "id": "r1"
                }
              },
              "base": {
                "side": "record",
                "now": {
                  "record": {
                    "record": "requirement",
                    "value": {
                      "id": "r1",
                      "text": "Lifts 200 g",
                      "priority": "must"
                    }
                  },
                  "revision": "5f1c"
                }
              },
              "project": {
                "side": "record",
                "now": {
                  "record": {
                    "record": "requirement",
                    "value": {
                      "id": "r1",
                      "text": "Lifts 200 g",
                      "priority": "must"
                    }
                  },
                  "revision": "5f1c"
                }
              },
              "attempt": {
                "side": "gone"
              }
            },
            {
              "id": "k2",
              "attempt_id": "try-1",
              "at": {
                "at": "text",
                "path": "firmware/arm.ino",
                "first_line": 3,
                "last_line": 4
              },
              "base": {
                "side": "text",
                "text": "a"
              },
              "project": {
                "side": "text",
                "text": "b"
              },
              "attempt": {
                "side": "text",
                "text": "c"
              }
            },
            {
              "id": "k3",
              "attempt_id": "try-1",
              "at": {
                "at": "file",
                "path": "photo.png"
              },
              "base": {
                "side": "gone"
              },
              "project": {
                "side": "file",
                "file": {
                  "path": "photo.png",
                  "bytes": 12,
                  "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                }
              },
              "attempt": {
                "side": "file",
                "file": {
                  "path": "photo.png",
                  "bytes": 12,
                  "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
                }
              }
            }
          ],
          "conditions": [],
          "obeyed": [],
          "steers": [],
          "left_out": [],
          "proposed": [
            {
              "id": "t9",
              "title": "Print the lid",
              "detail": "2 mm thick.",
              "state": "queued",
              "waits_for": [
                "t1"
              ],
              "requirements": [
                "r1"
              ],
              "discipline": "mechanical",
              "done_when": [
                {
                  "text": "It looks right",
                  "checked_by": {
                    "by": "user"
                  }
                }
              ]
            }
          ],
          "changed_nothing": true
        }
      }
    }
  },
  {
    "command_id": "c30",
    "result": "failed",
    "error": {
      "code": "disk_full",
      "message": "The disk is full.",
      "next_step": "Free some space and save again."
    }
  },
  {
    "command_id": "c31",
    "result": "failed",
    "error": {
      "code": "conflict",
      "message": "Someone else changed this first.",
      "next_step": "Look at both, then save again.",
      "conflicts": [
        {
          "target": {
            "record": "requirement",
            "id": "r1"
          },
          "now": {
            "record": {
              "record": "requirement",
              "value": {
                "id": "r1",
                "text": "Lifts 200 g",
                "priority": "must"
              }
            },
            "revision": "5f1c"
          }
        },
        {
          "target": {
            "record": "task",
            "id": "t1"
          }
        }
      ]
    }
  }
];

export const massReports: MassReport[] = [
  {
    "total": {
      "state": "known",
      "kg": 0.0297,
      "trust": "published_reference"
    },
    "known_kg": 0.0297,
    "unknown_parts": [],
    "unplaced_parts": [],
    "centre": {
      "state": "known",
      "at_mm": [
        0.0,
        4.0,
        0.0
      ],
      "trust": "calculated"
    },
    "inertia": {
      "state": "known",
      "moments": [
        3.0,
        4.0,
        5.0
      ],
      "products": [
        0.0,
        0.0,
        0.0
      ],
      "trust": "estimate"
    }
  },
  {
    "total": {
      "state": "unknown",
      "reason": "1 part has no known mass"
    },
    "known_kg": 0.027,
    "unknown_parts": [
      {
        "part_id": "lid",
        "count": 1,
        "reason": "Printed"
      }
    ],
    "unplaced_parts": [
      {
        "part_id": "servo",
        "count": 6,
        "reason": "Not placed yet"
      }
    ],
    "centre": {
      "state": "unknown",
      "reason": "6 pieces are not placed"
    },
    "inertia": {
      "state": "unknown",
      "reason": "6 pieces are not placed"
    }
  }
];

export const attempts: Attempt[] = [
  {
    "id": "try-0",
    "run_id": "run-1",
    "task_id": "t1",
    "agent_id": "mara",
    "state": "interrupted",
    "prompt_sent": true,
    "started_at": "2026-12-27T04:00:00Z",
    "ended_at": "2026-12-27T04:10:00Z"
  },
  {
    "id": "try-1",
    "run_id": "run-1",
    "task_id": "t1",
    "agent_id": "mara",
    "continues": "try-0",
    "state": "running",
    "prompt_sent": false,
    "started_at": "2026-12-27T04:00:00Z"
  },
  {
    "id": "try-2",
    "run_id": "run-1",
    "task_id": "t1",
    "agent_id": "mara",
    "helps": "try-1",
    "state": "submitted",
    "prompt_sent": true,
    "started_at": "2026-12-27T04:00:00Z"
  }
];

export const leases: Lease[] = [
  {
    "task_id": "t1",
    "attempt_id": "try-1",
    "number": 2,
    "until": "2026-12-27T04:12:00Z"
  }
];

export const reservations: Reservation[] = [
  {
    "id": "hold-1",
    "project_id": "desk-arm",
    "run_id": "run-1",
    "attempt_id": "try-1",
    "held": {
      "millionths": 1500000,
      "currency": "USD"
    },
    "state": {
      "state": "held"
    },
    "made_at": "2026-12-27T04:00:00Z"
  },
  {
    "id": "hold-2",
    "project_id": "desk-arm",
    "run_id": "run-1",
    "attempt_id": "try-1",
    "held": {
      "millionths": 1500000,
      "currency": "USD"
    },
    "state": {
      "state": "released"
    },
    "made_at": "2026-12-27T04:00:00Z"
  },
  {
    "id": "hold-3",
    "project_id": "desk-arm",
    "run_id": "run-1",
    "attempt_id": "try-1",
    "held": {
      "millionths": 1500000,
      "currency": "USD"
    },
    "state": {
      "state": "settled",
      "cost": {
        "state": "included"
      }
    },
    "made_at": "2026-12-27T04:00:00Z"
  },
  {
    "id": "hold-4",
    "project_id": "desk-arm",
    "run_id": "run-1",
    "attempt_id": "try-1",
    "held": {
      "millionths": 1500000,
      "currency": "USD"
    },
    "state": {
      "state": "settled",
      "cost": {
        "state": "known",
        "money": {
          "millionths": 1500000,
          "currency": "USD"
        }
      }
    },
    "made_at": "2026-12-27T04:00:00Z"
  }
];

export const conflicts: MergeConflict[] = [
  {
    "id": "k1",
    "attempt_id": "try-1",
    "at": {
      "at": "record",
      "target": {
        "record": "requirement",
        "id": "r1"
      }
    },
    "base": {
      "side": "record",
      "now": {
        "record": {
          "record": "requirement",
          "value": {
            "id": "r1",
            "text": "Lifts 200 g",
            "priority": "must"
          }
        },
        "revision": "5f1c"
      }
    },
    "project": {
      "side": "record",
      "now": {
        "record": {
          "record": "requirement",
          "value": {
            "id": "r1",
            "text": "Lifts 200 g",
            "priority": "must"
          }
        },
        "revision": "5f1c"
      }
    },
    "attempt": {
      "side": "gone"
    }
  },
  {
    "id": "k2",
    "attempt_id": "try-1",
    "at": {
      "at": "text",
      "path": "firmware/arm.ino",
      "first_line": 3,
      "last_line": 4
    },
    "base": {
      "side": "text",
      "text": "a"
    },
    "project": {
      "side": "text",
      "text": "b"
    },
    "attempt": {
      "side": "text",
      "text": "c"
    }
  },
  {
    "id": "k3",
    "attempt_id": "try-1",
    "at": {
      "at": "file",
      "path": "photo.png"
    },
    "base": {
      "side": "gone"
    },
    "project": {
      "side": "file",
      "file": {
        "path": "photo.png",
        "bytes": 12,
        "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
      }
    },
    "attempt": {
      "side": "file",
      "file": {
        "path": "photo.png",
        "bytes": 12,
        "sha256": "5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c5f1c"
      }
    }
  }
];
