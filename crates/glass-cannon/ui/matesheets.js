// The companion's pictures: a sheet for each character, as mate.js takes them, with its travel rows
// (run, leap, air) in a file of their own; and the door both of them use.
const MATE_SHEETS = {
  "scholar": {
    "src": "art/shugo/scholar.png",
    "columns": 16,
    "rows": 15,
    "feet": 304,
    "seat": 232,
    "grip": { "x": 128, "y": 48 },
    "body": { "x": 64, "y": 36, "w": 128 },
    "animations": {
      "stand": { "row": 0, "frames": 16, "fps": 8, "loop": true },
      "blink": { "row": 1, "frames": 4, "fps": 16, "loop": false },
      "walk": { "row": 2, "frames": 16, "fps": 20, "loop": true, "stride": 120 },
      "sit": { "row": 3, "frames": 10, "fps": 20, "loop": false },
      "sit-idle": { "row": 4, "frames": 16, "fps": 8, "loop": true },
      "wave": { "row": 5, "frames": 12, "fps": 16, "loop": false },
      "talk": { "row": 6, "frames": 8, "fps": 16, "loop": true },
      "busy": { "row": 7, "frames": 16, "fps": 12, "loop": true },
      "held": { "row": 8, "frames": 8, "fps": 12, "loop": true },
      "fall": { "row": 9, "frames": 4, "fps": 16, "loop": true },
      "land": { "row": 10, "frames": 8, "fps": 24, "loop": false },
      "sleep": { "row": 11, "frames": 12, "fps": 6, "loop": true },
      "wake": { "row": 12, "frames": 8, "fps": 16, "loop": false },
      "gaze": { "row": 13, "frames": 16, "fps": 8, "loop": true },
      "feed": {
        "row": 14,
        "frames": 12,
        "fps": 16,
        "loop": false,
        "release": 7,
        "hand": { "x": 220, "y": 141 }
      },
      "run": { "src": "art/shugo/travel-scholar.png", "columns": 16, "rows": 3, "row": 0, "frames": 12, "fps": 24, "loop": true, "stride": 220 },
      "leap": { "src": "art/shugo/travel-scholar.png", "columns": 16, "rows": 3, "row": 1, "frames": 6, "fps": 24, "loop": false, "off": 4 },
      "air": { "src": "art/shugo/travel-scholar.png", "columns": 16, "rows": 3, "row": 2, "frames": 8, "fps": 0, "loop": false }
    }
  },
  "merchant": {
    "src": "art/shugo/merchant.png",
    "columns": 16,
    "rows": 15,
    "feet": 304,
    "seat": 232,
    "grip": { "x": 128, "y": 48 },
    "body": { "x": 64, "y": 36, "w": 128 },
    "animations": {
      "stand": { "row": 0, "frames": 16, "fps": 8, "loop": true },
      "blink": { "row": 1, "frames": 4, "fps": 16, "loop": false },
      "walk": { "row": 2, "frames": 16, "fps": 20, "loop": true, "stride": 120 },
      "sit": { "row": 3, "frames": 10, "fps": 20, "loop": false },
      "sit-idle": { "row": 4, "frames": 16, "fps": 8, "loop": true },
      "wave": { "row": 5, "frames": 12, "fps": 16, "loop": false },
      "talk": { "row": 6, "frames": 8, "fps": 16, "loop": true },
      "busy": { "row": 7, "frames": 16, "fps": 12, "loop": true },
      "held": { "row": 8, "frames": 8, "fps": 12, "loop": true },
      "fall": { "row": 9, "frames": 4, "fps": 16, "loop": true },
      "land": { "row": 10, "frames": 8, "fps": 24, "loop": false },
      "sleep": { "row": 11, "frames": 12, "fps": 6, "loop": true },
      "wake": { "row": 12, "frames": 8, "fps": 16, "loop": false },
      "gaze": { "row": 13, "frames": 16, "fps": 8, "loop": true },
      "feed": {
        "row": 14,
        "frames": 12,
        "fps": 16,
        "loop": false,
        "release": 7,
        "hand": { "x": 234, "y": 95 }
      },
      "run": { "src": "art/shugo/travel-merchant.png", "columns": 16, "rows": 3, "row": 0, "frames": 12, "fps": 24, "loop": true, "stride": 220 },
      "leap": { "src": "art/shugo/travel-merchant.png", "columns": 16, "rows": 3, "row": 1, "frames": 6, "fps": 24, "loop": false, "off": 4 },
      "air": { "src": "art/shugo/travel-merchant.png", "columns": 16, "rows": 3, "row": 2, "frames": 8, "fps": 0, "loop": false }
    }
  }
};

const MATE_DOOR = {
  "src": "art/shugo/door.png",
  "columns": 16,
  "rows": 2,
  "foot": 304,
  "way": { "x": 73, "y": 30, "w": 110, "h": 274 },
  "animations": {
    "arrive": { "row": 0, "frames": 12, "fps": 16, "loop": false },
    "open": { "row": 1, "frames": 12, "fps": 16, "loop": false, "opened": 8 }
  }
};
