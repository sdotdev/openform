// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.
import type { Batch, Event, MassReport, Reply, Request } from "./generated";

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
    "project_id": "desk-arm",
    "session_id": "s1",
    "kind": "session.ready",
    "payload": {
      "provider": "codex",
      "resumed": false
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
    "kind": "turn.started",
    "payload": {
      "prompt": "Make the lid 2 mm taller",
      "asked_by": {
        "who": "user"
      }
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
    "kind": "reply.text",
    "payload": {
      "block": "b1",
      "first_piece": 0,
      "last_piece": 4,
      "text": "Done — the lid is 2 mm taller."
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
    "kind": "tool.started",
    "payload": {
      "call": "call_1",
      "tool": "edit",
      "label": "Change lid height",
      "part_id": "lid"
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
    "kind": "tool.renamed",
    "payload": {
      "call": "call_1",
      "label": "Edit parts/lid.json"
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
    "kind": "tool.output",
    "payload": {
      "call": "call_1",
      "first_piece": 0,
      "last_piece": 0,
      "text": "ok\n"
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
    "event_id": "e11",
    "sequence": 11,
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
    "event_id": "e12",
    "sequence": 12,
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
    "event_id": "e13",
    "sequence": 13,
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
      ]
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
    "kind": "approval.closed",
    "payload": {
      "approval_id": "approval-1",
      "asked_by": "agent",
      "outcome": "withdrawn",
      "interrupted": true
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
    "event_id": "e17",
    "sequence": 17,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "run_id": "run-1",
    "task_id": "t1",
    "agent_id": "mara",
    "kind": "task.assigned",
    "payload": {
      "title": "Clear the lid",
      "from": {
        "who": "agent",
        "agent_id": "lead"
      },
      "waits_for": [
        "t0"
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
    "run_id": "run-1",
    "task_id": "t1",
    "agent_id": "mara",
    "kind": "task.state",
    "payload": {
      "state": "blocked",
      "reason": "Waiting for the servo's size",
      "waits_for": []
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
    "event_id": "e20",
    "sequence": 20,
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
        "name": "Arm assembly",
        "revision": 3
      },
      "summary": "Lid moved up 2 mm"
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
    "agent_id": "mara",
    "kind": "cursor.pointed",
    "payload": {
      "part_id": "lid"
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
    "agent_id": "mara",
    "kind": "cursor.left",
    "payload": {}
  },
  {
    "event_id": "e23",
    "sequence": 23,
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
    "event_id": "e24",
    "sequence": 24,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "kind": "artifact.published",
    "payload": {
      "artifact": {
        "name": "Arm assembly",
        "revision": 3
      }
    }
  },
  {
    "event_id": "e25",
    "sequence": 25,
    "timestamp": "2026-12-27T04:00:00.25Z",
    "source": "test",
    "schema_version": 1,
    "project_id": "desk-arm",
    "kind": "test.recorded",
    "payload": {
      "name": "Lid clearance",
      "passed": true,
      "evidence": "2.0 mm at 135°"
    }
  },
  {
    "event_id": "e26",
    "sequence": 26,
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
    "event_id": "e27",
    "sequence": 27,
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
    "event_id": "e28",
    "sequence": 28,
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
    "event_id": "e29",
    "sequence": 29,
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
    "event_id": "e30",
    "sequence": 30,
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
    "event_id": "e31",
    "sequence": 31,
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
      "kind": "session.ready",
      "payload": {
        "provider": "codex",
        "resumed": false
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
      "event_id": "e3",
      "sequence": 3,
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
      "event_id": "e4",
      "sequence": 4,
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
      "event_id": "e5",
      "sequence": 5,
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
      "event_id": "e6",
      "sequence": 6,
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
      "event_id": "e7",
      "sequence": 7,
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
      "event_id": "e8",
      "sequence": 8,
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
      "event_id": "e9",
      "sequence": 9,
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
      "event_id": "e11",
      "sequence": 11,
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
      "event_id": "e12",
      "sequence": 12,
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
      "event_id": "e13",
      "sequence": 13,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "agent_id": "mara",
      "kind": "task.assigned",
      "payload": {
        "title": "Clear the lid",
        "from": {
          "who": "agent",
          "agent_id": "lead"
        },
        "waits_for": [
          "t0"
        ]
      }
    },
    {
      "event_id": "e14",
      "sequence": 14,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "run_id": "run-1",
      "task_id": "t1",
      "agent_id": "mara",
      "kind": "task.state",
      "payload": {
        "state": "blocked",
        "reason": "Waiting for the servo's size",
        "waits_for": []
      }
    },
    {
      "event_id": "e15",
      "sequence": 15,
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
      "event_id": "e16",
      "sequence": 16,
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
          "name": "Arm assembly",
          "revision": 3
        },
        "summary": "Lid moved up 2 mm"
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
      "agent_id": "mara",
      "kind": "cursor.pointed",
      "payload": {
        "part_id": "lid"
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
      "kind": "cursor.left",
      "payload": {}
    },
    {
      "event_id": "e19",
      "sequence": 19,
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
      "event_id": "e20",
      "sequence": 20,
      "timestamp": "2026-12-27T04:00:00.25Z",
      "source": "test",
      "schema_version": 1,
      "project_id": "desk-arm",
      "kind": "artifact.published",
      "payload": {
        "artifact": {
          "name": "Arm assembly",
          "revision": 3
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
      "kind": "test.recorded",
      "payload": {
        "name": "Lid clearance",
        "passed": true,
        "evidence": "2.0 mm at 135°"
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
      "event_id": "e23",
      "sequence": 23,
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
      "event_id": "e24",
      "sequence": 24,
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
      "event_id": "e25",
      "sequence": 25,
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
      "event_id": "e26",
      "sequence": 26,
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
  "head": 26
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
    "command": "open_project",
    "args": {
      "folder": "/work"
    }
  },
  {
    "command_id": "c4",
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
                  }
                }
              }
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
                    }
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
              ]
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
    "command_id": "c5",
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
        }
      ]
    }
  },
  {
    "command_id": "c6",
    "command": "make_independent",
    "args": {
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c7",
    "command": "close_project",
    "args": {
      "project_id": "desk-arm"
    }
  },
  {
    "command_id": "c8",
    "command": "read_events",
    "args": {
      "stream": {
        "stream": "app"
      },
      "after": 0
    }
  },
  {
    "command_id": "c9",
    "command": "connect",
    "args": {
      "provider": "codex"
    }
  },
  {
    "command_id": "c10",
    "command": "start_session",
    "args": {
      "project_id": "desk-arm",
      "provider": "codex",
      "run_id": "run-1"
    }
  },
  {
    "command_id": "c11",
    "command": "resume_session",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1"
    }
  },
  {
    "command_id": "c12",
    "command": "prompt",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1",
      "text": "Go"
    }
  },
  {
    "command_id": "c13",
    "command": "answer",
    "args": {
      "approval_id": "approval-1",
      "decision": "allow_for_run"
    }
  },
  {
    "command_id": "c14",
    "command": "stop",
    "args": {
      "project_id": "desk-arm",
      "session_id": "s1"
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
        "project_schema": 1,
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
            "schema_version": 1,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z"
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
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
                  }
                }
              }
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
              }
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
                    }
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
              ]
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
            "notice": "copy_check_failed",
            "why": "The list of projects could not be read."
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
            "schema_version": 1,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z"
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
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
                  }
                }
              }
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
              }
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
                    }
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
              ]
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
            "schema_version": 1,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z"
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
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
                  }
                }
              }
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
              }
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
                    }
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
              ]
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
            "known": 1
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
            "schema_version": 1,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z"
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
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
                  }
                }
              }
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
              }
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
                    }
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
              ]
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
            "schema_version": 1,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z"
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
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
                  }
                }
              }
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
              }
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
                    }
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
              ]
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
            "schema_version": 1,
            "id": "desk-arm",
            "name": "Desk arm",
            "created_at": "2026-12-27T04:00:00Z"
          },
          "brief": "# Desk arm\n\nHolds a lamp – and *moves*.\n",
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
                  }
                }
              }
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
              }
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
                    }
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
              ]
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
            "kind": "session.ready",
            "payload": {
              "provider": "codex",
              "resumed": false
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
            "event_id": "e3",
            "sequence": 3,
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
            "event_id": "e4",
            "sequence": 4,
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
            "event_id": "e5",
            "sequence": 5,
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
            "event_id": "e6",
            "sequence": 6,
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
            "event_id": "e7",
            "sequence": 7,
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
            "event_id": "e8",
            "sequence": 8,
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
            "event_id": "e9",
            "sequence": 9,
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
            "event_id": "e11",
            "sequence": 11,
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
            "event_id": "e12",
            "sequence": 12,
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
            "event_id": "e13",
            "sequence": 13,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "agent_id": "mara",
            "kind": "task.assigned",
            "payload": {
              "title": "Clear the lid",
              "from": {
                "who": "agent",
                "agent_id": "lead"
              },
              "waits_for": [
                "t0"
              ]
            }
          },
          {
            "event_id": "e14",
            "sequence": 14,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "run_id": "run-1",
            "task_id": "t1",
            "agent_id": "mara",
            "kind": "task.state",
            "payload": {
              "state": "blocked",
              "reason": "Waiting for the servo's size",
              "waits_for": []
            }
          },
          {
            "event_id": "e15",
            "sequence": 15,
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
            "event_id": "e16",
            "sequence": 16,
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
                "name": "Arm assembly",
                "revision": 3
              },
              "summary": "Lid moved up 2 mm"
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
            "agent_id": "mara",
            "kind": "cursor.pointed",
            "payload": {
              "part_id": "lid"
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
            "kind": "cursor.left",
            "payload": {}
          },
          {
            "event_id": "e19",
            "sequence": 19,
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
            "event_id": "e20",
            "sequence": 20,
            "timestamp": "2026-12-27T04:00:00.25Z",
            "source": "test",
            "schema_version": 1,
            "project_id": "desk-arm",
            "kind": "artifact.published",
            "payload": {
              "artifact": {
                "name": "Arm assembly",
                "revision": 3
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
            "kind": "test.recorded",
            "payload": {
              "name": "Lid clearance",
              "passed": true,
              "evidence": "2.0 mm at 135°"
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
            "event_id": "e23",
            "sequence": 23,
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
            "event_id": "e24",
            "sequence": 24,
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
            "event_id": "e25",
            "sequence": 25,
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
            "event_id": "e26",
            "sequence": 26,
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
        "head": 26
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
    "result": "failed",
    "error": {
      "code": "disk_full",
      "message": "The disk is full.",
      "next_step": "Free some space and save again."
    }
  },
  {
    "command_id": "c15",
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
    "unknown_parts": []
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
        "reason": "Printed"
      }
    ]
  }
];
