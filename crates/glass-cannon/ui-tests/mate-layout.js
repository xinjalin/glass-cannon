// An overlay's widgets on a screen of 2560 x 1440, for mate.test.mjs: boxes and no more. Each: id,
// its place (left, top, right, bottom) on a plan 2000 wide, so times 1.28 on the screen, what it is,
// and `stand: false` where there's nothing to stand on. The last hangs half off the screen.
const OWNER_LAYOUT = [
  { id: "meter", at: [1334, 783, 1740, 850], words: "meter" },
  { id: "cooldowns", at: [877, 835, 1115, 886], words: "cooldowns" },
  { id: "ledger", at: [1722, 1058, 1950, 1125], words: "ledger" },
  { id: "action-bar", at: [1190, 1093, 1716, 1125], words: "action bar" },
  { id: "action-bar-2", at: [1199, 1053, 1332, 1084], words: "action bar 2" },
  { id: "action-bar-3", at: [1199, 960, 1222, 1038], words: "" },
  { id: "vitals-left", at: [750, 538, 764, 598], stand: false, words: "" },
  { id: "vitals-right", at: [1228, 538, 1242, 598], stand: false, words: "" },
  { id: "timers", at: [1906, 390, 2094, 560], words: "half off the screen" },
].map(({ at: [left, top, right, bottom], ...more }) => ({ ...more, left: left * 1.28, top: top * 1.28, right: right * 1.28, bottom: bottom * 1.28 }));
