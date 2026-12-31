// The companion's voices: for each character its nyerks, its laughs and the lines it says. Each has
// its file, what's said in it (for the bubble), how long it is in seconds, and its kind. All are
// levelled alike, and low: -27 LUFS over their loudest 400 ms, where the alerts are at -20.
const MATE_VOICES = {
  scholar: {
    nyerks: [
      { file: "sounds/shugo/scholar-nyerk-01.ogg", text: "Nyerk!", seconds: 0.5, kind: "nyerk" },
      { file: "sounds/shugo/scholar-nyerk-02.ogg", text: "Nyerk!", seconds: 0.59, kind: "nyerk" },
      { file: "sounds/shugo/scholar-nyerk-03.ogg", text: "Nyerk!", seconds: 0.32, kind: "nyerk" },
      { file: "sounds/shugo/scholar-nyerk-04.ogg", text: "Nyerk!", seconds: 0.71, kind: "nyerk" },
      { file: "sounds/shugo/scholar-nyerk-05.ogg", text: "Nyerk!", seconds: 0.69, kind: "nyerk" },
      { file: "sounds/shugo/scholar-nyerk-06.ogg", text: "Nyerk!", seconds: 0.56, kind: "nyerk" },
      { file: "sounds/shugo/scholar-nyerk-07.ogg", text: "Nyerk!", seconds: 0.6, kind: "nyerk" },
    ],
    laughs: [
      { file: "sounds/shugo/scholar-laugh-01.ogg", text: "Akakak!", seconds: 0.86, kind: "laugh" },
    ],
    lines: [
      { file: "sounds/shugo/scholar-line-01.ogg", text: "Akakak! Oh, fancy seeing you here. Akakak!", seconds: 4.77, kind: "line" },
      { file: "sounds/shugo/scholar-line-02.ogg", text: "Take care, mighty Daeva!", seconds: 1.88, kind: "line" },
      { file: "sounds/shugo/scholar-line-03.ogg", text: "Wh... where'd you come from?", seconds: 2, kind: "line" },
      { file: "sounds/shugo/scholar-line-04.ogg", text: "Don't come any closer, nyerk!", seconds: 2.02, kind: "line" },
      { file: "sounds/shugo/scholar-line-05.ogg", text: "Oho! I can smell the scent of a rare map, nyerk!", seconds: 3.77, kind: "line" },
      { file: "sounds/shugo/scholar-line-06.ogg", text: "You surprise me for nothing. If you don't have the map, don't bother talking to me, nyerk!", seconds: 4.88, kind: "line" },
    ],
  },
  merchant: {
    nyerks: [
      { file: "sounds/shugo/merchant-nyerk-01.ogg", text: "Nyerk!", seconds: 0.45, kind: "nyerk" },
      { file: "sounds/shugo/merchant-nyerk-02.ogg", text: "Nyerk!", seconds: 0.35, kind: "nyerk" },
      { file: "sounds/shugo/merchant-nyerk-03.ogg", text: "Nyerk, nyerk!", seconds: 0.61, kind: "nyerk" },
      { file: "sounds/shugo/merchant-nyerk-04.ogg", text: "Nyerk!", seconds: 0.48, kind: "nyerk" },
      { file: "sounds/shugo/merchant-nyerk-05.ogg", text: "Nyerk!", seconds: 0.48, kind: "nyerk" },
      { file: "sounds/shugo/merchant-nyerk-06.ogg", text: "Nyerk!", seconds: 0.39, kind: "nyerk" },
    ],
    laughs: [
      { file: "sounds/shugo/merchant-laugh-01.ogg", text: "Akakak!", seconds: 0.61, kind: "laugh" },
      { file: "sounds/shugo/merchant-laugh-02.ogg", text: "Akakak!", seconds: 0.53, kind: "laugh" },
    ],
    lines: [
      { file: "sounds/shugo/merchant-line-01.ogg", text: "All goods, highest quality.", seconds: 1.68, kind: "line" },
      { file: "sounds/shugo/merchant-line-02.ogg", text: "Take care, mighty Daeva!", seconds: 1.8, kind: "line" },
      { file: "sounds/shugo/merchant-line-03.ogg", text: "Shugos can always help.", seconds: 1.65, kind: "line" },
      { file: "sounds/shugo/merchant-line-04.ogg", text: "I'm glad you're here.", seconds: 1.55, kind: "line" },
      { file: "sounds/shugo/merchant-line-05.ogg", text: "Powerful deals for powerful Daevas.", seconds: 2.39, kind: "line" },
      { file: "sounds/shugo/merchant-line-06.ogg", text: "Can I sell you something?", seconds: 1.17, kind: "line" },
      { file: "sounds/shugo/merchant-line-07.ogg", text: "Shugos always know a good deal.", seconds: 1.93, kind: "line" },
      { file: "sounds/shugo/merchant-line-08.ogg", text: "Business is bad, nyerk!", seconds: 2.06, kind: "line" },
      { file: "sounds/shugo/merchant-line-09.ogg", text: "Come back again, nyerk!", seconds: 1.58, kind: "line" },
      { file: "sounds/shugo/merchant-line-10.ogg", text: "Come back anytime!", seconds: 1.33, kind: "line" },
      { file: "sounds/shugo/merchant-line-11.ogg", text: "Nice to scam... uh, meet you!", seconds: 2.01, kind: "line" },
      { file: "sounds/shugo/merchant-line-12.ogg", text: "Thanks for your business! Akakak!", seconds: 1.82, kind: "line" },
      { file: "sounds/shugo/merchant-line-13.ogg", text: "Take care, kind Daeva!", seconds: 1.51, kind: "line" },
      { file: "sounds/shugo/merchant-line-14.ogg", text: "No refunds, nyerk!", seconds: 1.53, kind: "line" },
    ],
  },
};
