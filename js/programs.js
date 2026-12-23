// FORGE: programs as data (v0.42)
// ============================================
// One format for every program: the presets here and, later, programs people
// build themselves. It is plain data (no functions), so a custom program can be
// saved as JSON next to the logs.
//
// A program:
//   { id, name,
//     cycle:      [dayId, ...]   the slots the rotation walks through, in order
//     alternates: [dayId, ...]   days that can stand in for the scheduled one
//     days: { [dayId]: day } }
//
// A day:
//   { name, code, goal,            goal is a key of GOALS below
//     label?, color?, summary?,     override the goal's own (Back & Core)
//     bonus?,                       alternates only: true = does not advance the cycle
//     minutes: { light, normal, extended },
//     warmup: { name, duration, movements: [ { name, fig, text } ] },
//     exercises: [ slot, ... ] }
//
// A slot:
//   { move, tier, role, sets?, reps?, rpe?, rest?, tip?, finisherProgression? }
//   move   an id in MOVES (js/data.js). Ids never change: they key records and history.
//   tier   1, 2 or 3. Sizes are cumulative: Light = tier 1, Normal = 1-2, Extended = all.
//   role   primer, main, secondary, accessory, core or finisher. The day's goal turns
//          the role into sets, reps, RPE and rest. Any of those four written on the
//          slot wins over the goal. primer and finisher also set the Primer and
//          Finisher tags.
//   tip    replaces the move's own tip on this day only.
//
// Equipment is on each move (MOVES[id].equip, vocabulary in EQUIPMENT), not on
// the slot, so a home-gym version of a day can be checked against what a gym has.
//
// buildProgram() turns a program into the shapes the app has always read:
// FORGE_DATA.cycleDays, .alternates, .workouts and .programName.

const EQUIPMENT = {
  "barbell": "Barbell and plates",
  "ez-bar": "EZ bar",
  "dumbbell": "Dumbbells",
  "kettlebell": "Kettlebell",
  "cable": "Cable stack",
  "machine": "Gym machine or station",
  "bench": "Bench",
  "rack": "Squat rack",
  "pullup-bar": "Pull-up bar",
  "dip-bars": "Dip bars",
  "plate": "Weight plate"
};
// A move with equip: [] needs nothing but the floor (and maybe a wall).

const ROLES = ["primer", "main", "secondary", "accessory", "core", "finisher"];

// What a goal means for each role. The presets below were written by hand and
// override these often; a program built from scratch takes them as they are.
const GOALS = {
  power: {
    type: "power", label: "Power", color: "amber",
    summary: "Strength — heavy compounds, low reps, long rest",
    roles: {
      primer   : { sets: 2, reps: "to failure", rpe: "-", rest: 45 },
      main     : { sets: 4, reps: "5", rpe: "7-8", rest: 70 },
      secondary: { sets: 3, reps: "6-8", rpe: "8", rest: 60 },
      accessory: { sets: 3, reps: "10-12", rpe: "9", rest: 45 },
      core     : { sets: 3, reps: "10-12", rpe: "8", rest: 45 },
      finisher : { sets: 2, reps: "max time", rpe: "-", rest: 45 }
    }
  },
  hypertrophy: {
    type: "hypertrophy", label: "Hypertrophy", color: "cyan",
    summary: "Volume — moderate loads, higher reps, controlled tempos",
    roles: {
      primer   : { sets: 2, reps: "to failure", rpe: "-", rest: 45 },
      main     : { sets: 4, reps: "10-12", rpe: "8-9", rest: 60 },
      secondary: { sets: 3, reps: "8-12", rpe: "8-9", rest: 60 },
      accessory: { sets: 3, reps: "12-15", rpe: "9", rest: 45 },
      core     : { sets: 3, reps: "12-15", rpe: "7-8", rest: 45 },
      finisher : { sets: 2, reps: "max time", rpe: "-", rest: 45 }
    }
  },
  calisthenics: {
    type: "calisthenics", label: "Bodyweight", color: "green",
    summary: "Bodyweight volume: reps, tempo and harder variations instead of load",
    roles: {
      primer   : { sets: 3, reps: "5", rpe: "-", rest: 60 },
      main     : { sets: 4, reps: "12-20", rpe: "8", rest: 45 },
      secondary: { sets: 3, reps: "10-15", rpe: "8", rest: 45 },
      accessory: { sets: 3, reps: "15-20", rpe: "8", rest: 45 },
      core     : { sets: 3, reps: "10-12", rpe: "8", rest: 45 },
      finisher : { sets: 2, reps: "max time", rpe: "-", rest: 45 }
    }
  },
  kettlebell: {
    type: "kettlebell", label: "Kettlebell", color: "rose",
    summary: "Every pattern with a bell: hinge, squat, press, row, carry",
    roles: {
      primer   : { sets: 2, reps: "10", rpe: "7", rest: 45 },
      main     : { sets: 4, reps: "8-12", rpe: "8", rest: 60 },
      secondary: { sets: 3, reps: "6-8", rpe: "8", rest: 60 },
      accessory: { sets: 3, reps: "10-12", rpe: "8", rest: 45 },
      core     : { sets: 3, reps: "10-12", rpe: "8", rest: 45 },
      finisher : { sets: 2, reps: "max time", rpe: "-", rest: 45 }
    }
  },
  // v0.43, the quiz's "General fitness". Logged and compared like hypertrophy
  // (volume) and drawn in the same colour; only the label and numbers differ.
  general: {
    type: "hypertrophy", label: "General", color: "cyan",
    summary: "All-round fitness: moderate loads, steady reps, nothing to failure",
    roles: {
      primer   : { sets: 2, reps: "8", rpe: "6", rest: 45 },
      main     : { sets: 3, reps: "8-10", rpe: "7-8", rest: 70 },
      secondary: { sets: 3, reps: "10-12", rpe: "7-8", rest: 60 },
      accessory: { sets: 3, reps: "12-15", rpe: "8", rest: 45 },
      core     : { sets: 3, reps: "12-15", rpe: "7-8", rest: 45 },
      finisher : { sets: 2, reps: "max time", rpe: "-", rest: 45 }
    }
  }
};

// The goals the quiz offers, in its order. PH-PPL ignores them: its days
// carry their own goals.
const QUIZ_GOALS = [
  { id: "power", label: "Get stronger", sub: "Heavier weights, fewer reps" },
  { id: "hypertrophy", label: "Build muscle", sub: "Moderate weights, more reps" },
  { id: "general", label: "General fitness", sub: "A bit of both, nothing to failure" }
];

// Shared warm-ups for the presets: a day can name one instead of writing its own.
const WARMUPS = {
  upper: { name: "Dynamic Warm-Up", duration: "5 minutes", movements: [
    { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 forward and 10 back" },
    { name: "Band Pull-Aparts", fig: "band-pull-apart", text: "Band pull-aparts, 15 reps" },
    { name: "Scapular Push-Ups", fig: "scapular-pushup", text: "Scapular push-ups, 10 reps" },
    { name: "Light First Set", fig: "bb-flat-bench", text: "One light set of the first press, 10-12 easy reps" }
  ] },
  lower: { name: "Dynamic Warm-Up", duration: "5 minutes", movements: [
    { name: "Leg Swings", fig: ["leg-swing", "lateral-leg-swing"], text: "Leg swings, 10 each direction per leg" },
    { name: "Hip Circles", fig: "hip-circles", text: "Hip circles, 8 each direction per leg" },
    { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 10 slow reps to full depth" },
    { name: "Glute Bridges", fig: "glute-bridge", text: "Glute bridges, 10 reps with a squeeze at the top" }
  ] },
  full: { name: "Dynamic Warm-Up", duration: "5 minutes", movements: [
    { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 forward and 10 back" },
    { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 10 slow reps" },
    { name: "Cat-Cow", fig: "cat-cow", text: "Cat-cow, 8 slow reps" },
    { name: "Glute Bridges", fig: "glute-bridge", text: "Glute bridges, 10 reps" }
  ] }
};

const PROGRAMS = {
  "ph-ppl": {
    id: "ph-ppl",
    name: "PH-PPL",
    title: "Power/Hypertrophy PPL",
    perWeek: "6-day cycle",
    about: "Push, pull and legs twice through: once heavy, once for volume, with bodyweight, Back & Core and kettlebell days to swap in. Jonny's program.",
    // The six slots the rotation walks through, in order. Rest is a calendar
    // mark, not a slot. A = power, B = hypertrophy.
    cycle: ["push-a", "pull-a", "legs-a", "push-b", "pull-b", "legs-b"],
    // Days you can do instead of the scheduled one. They count as the slot
    // unless marked bonus: true.
    alternates: ["cal-push", "cal-pull", "cal-legs", "cal-full", "back-core", "kb-full"],
    days: {
      "push-a": {
        name: "Heavy Push", code: "P1", goal: "power",
        minutes: { light: 64, normal: 90, extended: 109 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 forward and 10 back" },
            { name: "Band Pull-Aparts", fig: "band-pull-apart", text: "Band pull-aparts, 15 reps with a light band, squeezing shoulder blades" },
            { name: "Push-Up Walkouts", fig: "pushup-walkout", text: "Push-up walkouts, 5 reps, walking hands out slowly into full push-up position" },
            { name: "Light Bench Press", fig: "bb-flat-bench", text: "Empty bar or light dumbbell bench press, 10-12 easy reps to groove the pattern" }
          ]
        },
        exercises: [
          { move: "explosive-pushup", tier: 1, role: "primer", finisherProgression: "Building toward handstand push-ups. Explosive push-ups develop pressing power." },
          { move: "bb-flat-bench", tier: 1, role: "main" },
          { move: "bb-overhead-press", tier: 1, role: "main" },
          { move: "incline-bb-press", tier: 2, role: "secondary" },
          { move: "weighted-dips-a", tier: 1, role: "secondary" },
          { move: "cg-bench-press", tier: 1, role: "secondary", reps: "8" },
          { move: "ez-skull-crusher", tier: 3, role: "accessory" },   // v0.53: was Incline Dumbbell Curl (curls live on pull days)
          { move: "cable-oh-tricep-ext", tier: 3, role: "accessory", reps: "12-15" },
          { move: "back-extension", tier: 1, role: "core", reps: "12-15", rpe: "7-8" },
          { move: "reverse-crunch", tier: 2, role: "core", reps: "12-15", rpe: "8-9" },
          { move: "db-lateral-raise", tier: 1, role: "accessory", reps: "12-15", rpe: "8-9" }
        ]
      },
      "pull-a": {
        name: "Heavy Pull", code: "B1", goal: "power",
        minutes: { light: 62, normal: 87, extended: 106 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Band Pull-Aparts", fig: "band-pull-apart", text: "Band pull-aparts, 15 reps" },
            { name: "Cat-Cow", fig: "cat-cow", text: "Cat-cow stretches, 8 slow reps through full spinal range" },
            { name: "Thoracic Rotations", fig: "thoracic-rotation", text: "Thoracic rotations from half-kneeling, 8 each side" },
            { name: "Light Pulldowns or Rows", fig: ["wide-lat-pulldown","db-row"], text: "Light lat pulldowns or light dumbbell rows, 10 reps to wake up the lats" }
          ]
        },
        exercises: [
          { move: "bb-bent-row", tier: 1, role: "main" },
          { move: "weighted-pullup", tier: 1, role: "main", reps: "5-6", rpe: "8" },
          { move: "chest-supported-row", tier: 1, role: "secondary", reps: "10" },
          { move: "bb-shrugs", tier: 1, role: "accessory", reps: "8", rpe: "8", rest: 60 },
          { move: "bb-curls", tier: 1, role: "accessory", reps: "8", rpe: "8", rest: 60 },
          { move: "preacher-curl", tier: 2, role: "accessory" },
          { move: "incline-db-curl", tier: 3, role: "accessory" },   // v0.53: was EZ-Bar Skull Crusher (triceps live on push days)
          { move: "rear-delt-flyes", tier: 3, role: "accessory", reps: "12-15" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "plank", tier: 1, role: "core", reps: "30-60s", rpe: "8" },   // v0.57.3: was Dead Bug (Jonny, Dec 21)
          { move: "dead-hang", tier: 1, role: "finisher", finisherProgression: "Building toward advanced pull-up variations. Dead hangs develop grip endurance and scapular stability." }
        ]
      },
      "legs-a": {
        name: "Heavy Legs", code: "L1", goal: "power",
        minutes: { light: 63, normal: 87, extended: 105 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Leg Swings", fig: "leg-swing", text: "Leg swings front to back, 10 each leg" },
            { name: "Lateral Leg Swings", fig: "lateral-leg-swing", text: "Lateral leg swings, 10 each" },
            { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 10 slow reps focusing on depth" },
            { name: "Walking Lunges", fig: "walking-lunges", text: "Walking lunges, 8 each leg" },
            { name: "Hip Circles", fig: "hip-circles", text: "Hip circles (standing, big circles with the knee), 8 each direction per leg" }
          ]
        },
        exercises: [
          { move: "kb-swings", tier: 1, role: "primer", sets: 3, reps: "15", rpe: "7" },
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "romanian-deadlift", tier: 1, role: "main" },
          { move: "leg-press", tier: 1, role: "secondary", reps: "8" },
          { move: "seated-leg-curl", tier: 3, role: "accessory" },
          { move: "hip-adduction", tier: 3, role: "accessory", reps: "15-20", rpe: "8-9" },
          { move: "standing-calf-raise", tier: 1, role: "accessory", sets: 4, reps: "10", rpe: "8", rest: 60 },
          { move: "hanging-leg-raise", tier: 1, role: "core" },
          { move: "farmer-carry", tier: 2, role: "core", reps: "30-60s", rest: 60 },
          { move: "pallof-press", tier: 2, role: "core", reps: "12-15 ea" },
          { move: "tibialis-raise", tier: 1, role: "accessory", reps: "15-20", rpe: "8" }
        ]
      },
      "push-b": {
        name: "Volume Push", code: "P2", goal: "hypertrophy",
        // v0.53 moved the two tier 3 curls to Volume Pull, which left Extended
        // the same as Normal. v0.57.2 (Jonny, Dec 20): two push moves in their place.
        minutes: { light: 58, normal: 84, extended: 102 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 each direction" },
            { name: "Band Dislocates", fig: "band-dislocate", text: "Band dislocates (pass band over and behind head), 10 slow reps" },
            { name: "Scapular Push-Ups", fig: "scapular-pushup", text: "Scapular push-ups (protract and retract shoulder blades without bending elbows), 10 reps" },
            { name: "Light Cable Flyes", fig: "cable-flyes", text: "Light cable flyes, 12 reps to get blood into the chest" }
          ]
        },
        exercises: [
          { move: "pike-pushup", tier: 1, role: "primer", finisherProgression: "Building toward handstand push-ups. Pike push-ups build overhead pressing strength and shoulder stability." },
          { move: "db-incline-press", tier: 1, role: "main" },
          { move: "cable-flyes", tier: 1, role: "accessory" },
          { move: "db-lateral-raise", tier: 1, role: "accessory", sets: 4, rpe: "8-9" },
          { move: "tricep-pushdown", tier: 1, role: "accessory" },
          { move: "cable-oh-tricep-ext", tier: 2, role: "accessory" },
          // v0.53: Behind-the-Body Cable Curl and EZ-Bar Reverse Curl moved to Volume Pull.
          { move: "back-extension", tier: 1, role: "core" },
          { move: "crunch-machine", tier: 2, role: "core", reps: "15-20", rpe: "8-9" },
          { move: "cable-lateral-raise", tier: 1, role: "accessory", reps: "12-15 ea" },
          // v0.57.2: Extended only.
          { move: "machine-chest-press", tier: 3, role: "secondary", reps: "10-12" },
          { move: "diamond-pushup", tier: 3, role: "accessory", reps: "8-15" }
        ]
      },
      "pull-b": {
        name: "Volume Pull", code: "B2", goal: "hypertrophy",
        minutes: { light: 58, normal: 84, extended: 110 },   // v0.53: was 102; one more tier 3 move (about 8 min)
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Band Pull-Aparts", fig: "band-pull-apart", text: "Band pull-aparts, 15 reps" },
            { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 each direction" },
            { name: "Scapular Pull-Ups", fig: "scapular-pull", text: "Scapular pull-ups (pull shoulder blades down without bending elbows), 8 reps" },
            { name: "Single-Arm Dumbbell Rows", fig: "db-row", text: "Light single-arm dumbbell rows, 12 reps to activate the lats" }
          ]
        },
        exercises: [
          { move: "inverted-row", tier: 1, role: "primer", finisherProgression: "Building toward advanced pull-up variations. Inverted rows build horizontal pulling endurance." },
          { move: "seated-cable-row", tier: 1, role: "main" },
          { move: "wide-lat-pulldown", tier: 1, role: "main" },
          { move: "face-pulls", tier: 1, role: "accessory", reps: "15", rpe: "8" },
          { move: "db-shrugs", tier: 2, role: "accessory" },
          { move: "db-hammer-curls", tier: 1, role: "accessory", reps: "12" },
          { move: "rear-delt-flyes", tier: 2, role: "accessory" },
          // v0.53: the curls from Volume Push, in place of a second Tricep Pushdown.
          { move: "cable-curl-behind", tier: 3, role: "accessory", reps: "12-15 ea" },
          { move: "ez-reverse-curl", tier: 3, role: "accessory" },
          { move: "wrist-curl", tier: 3, role: "accessory", reps: "15-20" },
          { move: "back-extension", tier: 1, role: "core" },
          { move: "pallof-press", tier: 1, role: "core", reps: "12-15 ea", rpe: "8" }
        ]
      },
      "legs-b": {
        name: "Volume Legs", code: "L2", goal: "hypertrophy",
        minutes: { light: 67, normal: 91, extended: 110 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Leg Swings", fig: ["leg-swing","lateral-leg-swing"], text: "Leg swings, 10 each direction per leg" },
            { name: "Hip Circles", fig: "hip-circles", text: "Hip circles, 8 each direction" },
            { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 10 reps" },
            { name: "Glute Bridges", fig: "glute-bridge", text: "Glute bridges on the floor, 10 reps with squeeze at top" },
            { name: "Lateral Band Walks", fig: "lateral-band-walk", text: "Lateral band walks, 10 steps each direction (if band available)" }
          ]
        },
        exercises: [
          { move: "assisted-pistol-squat", tier: 1, role: "primer", reps: "max each leg", finisherProgression: "Building toward full unassisted pistol squats. Assisted pistols build single-leg strength, balance, and ankle mobility." },
          { move: "bulgarian-split-squat", tier: 1, role: "main", reps: "10-12 each" },
          { move: "lying-leg-curl", tier: 1, role: "accessory", sets: 4, reps: "12" },
          { move: "leg-extension", tier: 1, role: "accessory", sets: 4, reps: "12" },
          { move: "hip-abduction", tier: 1, role: "accessory", reps: "15-20", rpe: "8-9" },
          { move: "walking-lunges", tier: 2, role: "secondary", reps: "12 each" },
          { move: "hip-thrust", tier: 3, role: "secondary", rest: 45 },
          { move: "seated-calf-raise", tier: 1, role: "accessory", sets: 4, reps: "15" },
          { move: "standing-calf-raise", tier: 3, role: "accessory", reps: "10", rpe: "8" },
          { move: "suitcase-carry", tier: 2, role: "core", reps: "30-60s ea", rpe: "8", rest: 60 },
          { move: "back-extension", tier: 1, role: "core" },
          { move: "reverse-crunch", tier: 1, role: "core", rpe: "8-9" }
        ]
      },
      "cal-push": {
        name: "Calisthenics Push", code: "CP", goal: "calisthenics",
        summary: "Pushing volume with no equipment beyond the floor and a bench or bar",
        minutes: { light: 28, normal: 55, extended: 78 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 forward and 10 back" },
            { name: "Scapular Push-Ups", fig: "scapular-pushup", text: "Scapular push-ups, 12 reps from a plank" },
            { name: "Wrist Circles and Rocks", fig: "wrist-rocks", text: "Wrist circles and wrist rocks, 30 seconds" },
            { name: "Slow Push-Ups", fig: "pushup", text: "Slow push-ups, 8 reps at half effort" }
          ]
        },
        exercises: [
          { move: "pike-pushup", tier: 2, role: "primer", reps: "8-15", rpe: "8-9", rest: 45, finisherProgression: "Primer for the handstand push-up. Fresh legs on this, not leftovers." },
          { move: "pushup", tier: 1, role: "main" },
          { move: "bench-dip", tier: 2, role: "secondary" },
          { move: "diamond-pushup", tier: 2, role: "secondary", reps: "8-15", rpe: "8-9" },
          { move: "archer-pushup", tier: 3, role: "secondary", reps: "5-8 ea", rpe: "9", rest: 60 },
          { move: "superman", tier: 1, role: "core", reps: "30s", rpe: "7" },
          { move: "hollow-hold", tier: 3, role: "core", reps: "20-40s" },
          { move: "side-plank", tier: 1, role: "core", sets: 2, reps: "20-40s ea", rpe: "8", rest: 30 }   // v0.57.3: was Dead Bug
        ]
      },
      "cal-pull": {
        name: "Calisthenics Pull", code: "CB", goal: "calisthenics",
        summary: "Pulling volume from a bar. Park pull-up bar or anything you can hang from",
        minutes: { light: 28, normal: 55, extended: 78 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 each direction" },
            { name: "Scapular Pulls", fig: "scapular-pull", text: "Scapular pulls from a dead hang, 8 reps" },
            { name: "Band Pull-Aparts", fig: "band-pull-apart", text: "Band pull-aparts or arm swings, 15 reps" },
            { name: "Easy Pull-Ups", fig: "pullup-bw", text: "Two easy sets of 3 pull-ups at half effort" }
          ]
        },
        exercises: [
          { move: "pullup-bw", tier: 1, role: "main", reps: "5-12", rpe: "8-9", rest: 60 },
          { move: "inverted-row", tier: 1, role: "secondary", tip: "Bar at hip height, body straight, pull the chest to the bar. Lower the bar to make it harder, raise it to make it easier. Horizontal pulling, which balances all the pushing." },
          { move: "chinup-bw", tier: 2, role: "secondary", reps: "6-12", rpe: "8-9", rest: 60 },
          { move: "superman", tier: 1, role: "core", reps: "30s", rpe: "7" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "bird-dog", tier: 1, role: "core", sets: 2, reps: "10-12 ea", rpe: "7", rest: 30 },
          { move: "hollow-hold", tier: 3, role: "core", reps: "20-40s" },
          { move: "dead-hang", tier: 3, role: "finisher", finisherProgression: "Grip endurance for every pulling movement you own. Always last, never before the rows." }
        ]
      },
      "cal-legs": {
        name: "Calisthenics Legs", code: "CL", goal: "calisthenics",
        summary: "Leg volume through tempo, single-leg work, and reps instead of load",
        minutes: { light: 28, normal: 55, extended: 78 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Leg Swings", fig: ["leg-swing","lateral-leg-swing"], text: "Leg swings, 10 each direction per leg" },
            { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 15 easy reps" },
            { name: "Walking Knee Hugs", fig: "knee-hug", text: "Walking knee hugs and ankle rolls, 30 seconds" },
            { name: "Glute Bridges", fig: "glute-bridge", text: "Glute bridges, 15 reps" }
          ]
        },
        exercises: [
          { move: "broad-jump", tier: 2, role: "primer", finisherProgression: "Hip power without a box to catch your shin. Fresh, before the legs are cooked." },
          { move: "bw-squat", tier: 1, role: "main", reps: "20-30", rpe: "7-8" },
          { move: "single-leg-rdl", tier: 1, role: "secondary", reps: "10-12 ea" },
          { move: "bw-lunge", tier: 2, role: "secondary", reps: "16-20 ea" },
          { move: "step-up", tier: 2, role: "secondary", reps: "12-15 ea" },
          { move: "glute-bridge", tier: 2, role: "secondary", reps: "12-15 ea" },
          { move: "bw-calf-raise", tier: 1, role: "accessory", reps: "15-20 ea" },
          { move: "wall-sit", tier: 3, role: "core", reps: "max time" },
          { move: "assisted-pistol-squat", tier: 3, role: "secondary", sets: 2, reps: "max ea", rpe: "-", tip: "Hold a post or doorframe for balance, one leg forward, sit all the way down. Use as little assistance as you can manage. Building to the unassisted pistol." }
        ]
      },
      "cal-full": {
        name: "Calisthenics Full Body", code: "CF", goal: "calisthenics",
        summary: "One session that touches everything. The travel and no-gym default",
        minutes: { light: 30, normal: 58, extended: 82 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Arm Circles and Leg Swings", fig: ["arm-circles","leg-swing"], text: "Arm circles and leg swings, 30 seconds each" },
            { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 15 reps" },
            { name: "Scapular Push-Ups", fig: "scapular-pushup", text: "Scapular push-ups, 10 reps" },
            { name: "Glute Bridges", fig: "glute-bridge", text: "Glute bridges, 15 reps" }
          ]
        },
        exercises: [
          { move: "pushup", tier: 1, role: "main" },
          { move: "pullup-bw", tier: 1, role: "main", reps: "5-12", rpe: "8-9", rest: 60 },
          { move: "bw-squat", tier: 1, role: "main", reps: "20-30", rpe: "7-8" },
          { move: "hollow-hold", tier: 1, role: "core", sets: 2, reps: "20-40s", rest: 30 },
          { move: "inverted-row", tier: 2, role: "secondary", tip: "Bar at hip height, body straight, pull the chest to the bar. Lower the bar to make it harder, raise it to make it easier. Horizontal pulling, which balances all the pushing." },
          { move: "single-leg-rdl", tier: 2, role: "secondary", reps: "10-12 ea" },
          { move: "superman", tier: 2, role: "core", reps: "30s", rpe: "7" },
          { move: "pike-pushup", tier: 3, role: "secondary", reps: "8-15", rpe: "8-9" },
          { move: "hanging-leg-raise", tier: 3, role: "core" },
          { move: "burpee", tier: 3, role: "secondary", rest: 60 }
        ]
      },
      "back-core": {
        name: "Back & Core", code: "C", goal: "power",
        label: "Posterior & Core", color: "violet", bonus: true,
        summary: "Lower back, upper back and core, in one session",
        minutes: { light: 32, normal: 57, extended: 80 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Cat-Cow", fig: "cat-cow", text: "Cat-cow, 10 slow reps" },
            { name: "Bird Dog", fig: "bird-dog", text: "Bird dog, 8 reps each side" },
            { name: "Band Pull-Aparts", fig: "band-pull-apart", text: "Band pull-aparts, 15 reps" },
            { name: "Glute Bridges", fig: "glute-bridge", text: "Glute bridges, 15 reps" }
          ]
        },
        exercises: [
          { move: "back-extension", tier: 1, role: "core", reps: "12-15", rpe: "7-8" },
          { move: "chest-supported-row", tier: 1, role: "secondary", reps: "10-12" },
          { move: "plank", tier: 1, role: "core", reps: "30-60s", rpe: "8" },   // v0.57.3: was Dead Bug (Jonny, Dec 21)
          { move: "rear-delt-flyes", tier: 1, role: "accessory", reps: "12-15" },
          { move: "face-pulls", tier: 2, role: "accessory", reps: "15", rpe: "8" },
          { move: "pallof-press", tier: 2, role: "core", reps: "12-15 ea" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "bird-dog", tier: 3, role: "core", reps: "10-12 ea", rpe: "7" },
          { move: "decline-plate-crunch", tier: 3, role: "core", reps: "12-15", rpe: "8-9" },
          { move: "suitcase-carry", tier: 3, role: "core", reps: "30-60s ea", rest: 60 },
          { move: "hip-thrust", tier: 3, role: "secondary", reps: "8-12", rpe: "8-9", rest: 45 }
        ]
      },
      "kb-full": {
        name: "Kettlebell Full Body", code: "KB", goal: "kettlebell",
        bonus: true,
        minutes: { light: 35, normal: 60, extended: 80 },
        warmup: {
          name: "Dynamic Warm-Up",
          duration: "5 minutes",
          movements: [
            { name: "Arm Circles", fig: "arm-circles", text: "Arm circles, 10 forward and 10 back" },
            { name: "Hip Circles", fig: "hip-circles", text: "Hip circles, 8 each direction per leg" },
            { name: "Bodyweight Squats", fig: "bw-squat", text: "Bodyweight squats, 10 slow reps to full depth" },
            { name: "Light Swings", fig: "kb-swings", text: "Light kettlebell swings, 10 easy reps to wake up the hips" }
          ]
        },
        exercises: [
          { move: "kb-swings", tier: 1, role: "main", reps: "15", rpe: "7-8" },
          { move: "kb-goblet-squat", tier: 1, role: "main" },
          { move: "kb-press", tier: 1, role: "secondary", reps: "6-8 ea" },
          { move: "kb-row", tier: 1, role: "secondary", reps: "8-10 ea", rest: 45 },
          { move: "kb-floor-press", tier: 1, role: "secondary", reps: "8-10 ea", rest: 45 },
          { move: "kb-clean", tier: 2, role: "secondary", reps: "5 ea", rpe: "7-8" },
          { move: "kb-reverse-lunge", tier: 2, role: "secondary", reps: "8 ea" },
          { move: "suitcase-carry", tier: 2, role: "core", reps: "30-60s ea", rest: 60, tip: "One kettlebell, one side, walk without leaning. The obliques on the empty side are doing the work, fighting to keep you upright. Switch hands each set." },
          { move: "kb-getup", tier: 3, role: "secondary", reps: "1 ea", rpe: "7" },
          { move: "kb-windmill", tier: 3, role: "secondary", sets: 2, reps: "5 ea", rpe: "7", rest: 45 }
        ]
      }
    }
  },

  // ----- Presets (v0.43). Gym only. Their days take the goal picked in the
  // quiz (goal: "$goal"), so the same split runs strength, muscle or general
  // rep ranges. sets on a slot trims volume; reps always come from the goal,
  // except on holds, which count seconds.

  "fb-restart": {
    id: "fb-restart",
    name: "Full Body Restart",
    perWeek: "2 days a week",
    about: "Two full-body days on machines and cables. Easy to learn, easy to recover from. For starting out or coming back.",
    cycle: ["fbr-a", "fbr-b"],
    alternates: [],
    days: {
      "fbr-a": {
        name: "Leg Press Restart", code: "R1", goal: "$goal", warmup: "full",
        exercises: [
          { move: "leg-press", tier: 1, role: "main", sets: 3 },
          { move: "machine-chest-press", tier: 1, role: "main", sets: 3 },
          { move: "seated-cable-row", tier: 1, role: "main", sets: 3 },
          { move: "seated-leg-curl", tier: 2, role: "accessory", sets: 2 },
          { move: "db-lateral-raise", tier: 2, role: "accessory", sets: 2 },
          { move: "crunch-machine", tier: 2, role: "core", sets: 2 },
          { move: "tricep-pushdown", tier: 3, role: "accessory", sets: 2 },
          { move: "cable-curl", tier: 3, role: "accessory", sets: 2 }
        ]
      },
      "fbr-b": {
        name: "Squat Restart", code: "R2", goal: "$goal", warmup: "full",
        exercises: [
          { move: "hack-squat", tier: 1, role: "main", sets: 3 },
          { move: "neutral-lat-pulldown", tier: 1, role: "main", sets: 3 },
          { move: "machine-shoulder-press", tier: 1, role: "main", sets: 3 },
          { move: "leg-extension", tier: 2, role: "accessory", sets: 2 },
          { move: "pec-deck", tier: 2, role: "accessory", sets: 2 },
          { move: "plank", tier: 2, role: "core", sets: 2, reps: "20-40s" },
          { move: "reverse-pec-deck", tier: 3, role: "accessory", sets: 2 },
          { move: "leg-press-calf-raise", tier: 3, role: "accessory", sets: 2 }
        ]
      }
    }
  },

  "fb3": {
    id: "fb3",
    name: "Full Body 3",
    perWeek: "3 days a week",
    about: "Three full-body days, each built on a squat or hinge, a press and a pull. The default when you skip the quiz.",
    cycle: ["fb3-a", "fb3-b", "fb3-c"],
    alternates: [],
    days: {
      "fb3-a": {
        name: "Squat Day", code: "F1", goal: "$goal", warmup: "full",
        exercises: [
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "db-bench-press", tier: 1, role: "main" },
          { move: "seated-cable-row", tier: 1, role: "secondary" },
          { move: "seated-leg-curl", tier: 2, role: "accessory" },
          { move: "db-lateral-raise", tier: 2, role: "accessory" },
          { move: "reverse-crunch", tier: 2, role: "core" },
          { move: "tricep-pushdown", tier: 3, role: "accessory" },
          { move: "db-curl", tier: 3, role: "accessory" }
        ]
      },
      "fb3-b": {
        name: "Deadlift Day", code: "F2", goal: "$goal", warmup: "full",
        exercises: [
          { move: "romanian-deadlift", tier: 1, role: "main" },
          { move: "db-shoulder-press", tier: 1, role: "main" },
          { move: "wide-lat-pulldown", tier: 1, role: "secondary" },
          { move: "leg-extension", tier: 2, role: "accessory" },
          { move: "face-pulls", tier: 2, role: "accessory" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "standing-calf-raise", tier: 3, role: "accessory" },
          { move: "db-hammer-curls", tier: 3, role: "accessory" }
        ]
      },
      "fb3-c": {
        name: "Leg Press Day", code: "F3", goal: "$goal", warmup: "full",
        exercises: [
          { move: "leg-press", tier: 1, role: "main" },
          { move: "incline-bb-press", tier: 1, role: "main" },
          { move: "chest-supported-row", tier: 1, role: "secondary" },
          { move: "hip-thrust", tier: 2, role: "secondary" },
          { move: "cable-lateral-raise", tier: 2, role: "accessory" },
          { move: "back-extension", tier: 2, role: "core" },
          { move: "cable-flyes", tier: 3, role: "accessory" },
          { move: "crunch-machine", tier: 3, role: "core" }
        ]
      }
    }
  },

  "ulf": {
    id: "ulf",
    name: "Upper/Lower/Full",
    perWeek: "3 days a week",
    about: "An upper day, a lower day and a full-body day with the heavy barbell lifts. For lifters who already know them.",
    cycle: ["ulf-upper", "ulf-lower", "ulf-full"],
    alternates: [],
    days: {
      "ulf-upper": {
        name: "Upper", code: "UP", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "bb-flat-bench", tier: 1, role: "main" },
          { move: "bb-bent-row", tier: 1, role: "main" },
          { move: "bb-overhead-press", tier: 1, role: "secondary" },
          { move: "weighted-pullup", tier: 1, role: "secondary" },
          { move: "db-lateral-raise", tier: 2, role: "accessory" },
          { move: "tricep-pushdown", tier: 2, role: "accessory" },
          { move: "bb-curls", tier: 2, role: "accessory" },
          { move: "face-pulls", tier: 3, role: "accessory" },
          { move: "cable-oh-tricep-ext", tier: 3, role: "accessory" }
        ]
      },
      "ulf-lower": {
        name: "Lower", code: "LO", goal: "$goal", warmup: "lower",
        exercises: [
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "romanian-deadlift", tier: 1, role: "main" },
          { move: "leg-press", tier: 1, role: "secondary" },
          { move: "lying-leg-curl", tier: 2, role: "accessory" },
          { move: "standing-calf-raise", tier: 2, role: "accessory" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "leg-extension", tier: 3, role: "accessory" },
          { move: "hip-adduction", tier: 3, role: "accessory" }
        ]
      },
      "ulf-full": {
        name: "Full Body", code: "FB", goal: "$goal", warmup: "full",
        exercises: [
          { move: "conventional-deadlift", tier: 1, role: "main", sets: 3 },
          { move: "incline-bb-press", tier: 1, role: "secondary" },
          { move: "front-squat", tier: 1, role: "secondary" },
          { move: "seated-cable-row", tier: 1, role: "secondary" },
          { move: "cable-lateral-raise", tier: 2, role: "accessory" },
          { move: "decline-plate-crunch", tier: 2, role: "core" },
          { move: "db-hammer-curls", tier: 2, role: "accessory" },
          { move: "rear-delt-flyes", tier: 3, role: "accessory" },
          { move: "seated-calf-raise", tier: 3, role: "accessory" }
        ]
      }
    }
  },

  "ul4": {
    id: "ul4",
    name: "Upper/Lower",
    perWeek: "4 days a week",
    about: "Upper body, lower body, twice a week each. The A days lead with barbells, the B days with dumbbells and machines.",
    cycle: ["ul-upper-a", "ul-lower-a", "ul-upper-b", "ul-lower-b"],
    alternates: [],
    days: {
      "ul-upper-a": {
        name: "Bench Upper", code: "UA", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "bb-flat-bench", tier: 1, role: "main" },
          { move: "bb-bent-row", tier: 1, role: "main" },
          { move: "db-shoulder-press", tier: 1, role: "secondary" },
          { move: "wide-lat-pulldown", tier: 1, role: "secondary" },
          { move: "db-lateral-raise", tier: 2, role: "accessory" },
          { move: "tricep-pushdown", tier: 2, role: "accessory" },
          { move: "db-curl", tier: 3, role: "accessory" },
          { move: "face-pulls", tier: 3, role: "accessory" }
        ]
      },
      "ul-lower-a": {
        name: "Squat Lower", code: "LA", goal: "$goal", warmup: "lower",
        exercises: [
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "romanian-deadlift", tier: 1, role: "secondary" },
          { move: "leg-extension", tier: 1, role: "accessory" },
          { move: "seated-leg-curl", tier: 2, role: "accessory" },
          { move: "standing-calf-raise", tier: 2, role: "accessory" },
          { move: "reverse-crunch", tier: 2, role: "core" },
          { move: "hip-abduction", tier: 3, role: "accessory" },
          { move: "back-extension", tier: 3, role: "core" }
        ]
      },
      "ul-upper-b": {
        name: "Incline Upper", code: "UB", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "db-incline-press", tier: 1, role: "main" },
          { move: "neutral-lat-pulldown", tier: 1, role: "main" },
          { move: "machine-chest-press", tier: 1, role: "secondary" },
          { move: "tbar-row", tier: 1, role: "secondary" },
          { move: "cable-lateral-raise", tier: 2, role: "accessory" },
          { move: "cable-oh-tricep-ext", tier: 2, role: "accessory" },
          { move: "preacher-curl", tier: 3, role: "accessory" },
          { move: "reverse-pec-deck", tier: 3, role: "accessory" }
        ]
      },
      "ul-lower-b": {
        name: "Hack Squat Lower", code: "LB", goal: "$goal", warmup: "lower",
        exercises: [
          { move: "hack-squat", tier: 1, role: "main" },
          { move: "hip-thrust", tier: 1, role: "secondary" },
          { move: "lying-leg-curl", tier: 1, role: "accessory" },
          { move: "leg-press", tier: 2, role: "secondary" },
          { move: "seated-calf-raise", tier: 2, role: "accessory" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "hip-adduction", tier: 3, role: "accessory" },
          { move: "crunch-machine", tier: 3, role: "core" }
        ]
      }
    }
  },

  "rppl": {
    id: "rppl",
    name: "Rolling PPL",
    perWeek: "4 to 6 days a week",
    about: "Push, pull, legs, then round again. Train 4, 5 or 6 days a week: the cycle just rolls on from wherever you left off.",
    cycle: ["rppl-push", "rppl-pull", "rppl-legs"],
    alternates: [],
    days: {
      "rppl-push": {
        name: "Push", code: "P", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "bb-flat-bench", tier: 1, role: "main" },
          { move: "db-shoulder-press", tier: 1, role: "secondary" },
          { move: "db-incline-press", tier: 1, role: "secondary" },
          { move: "db-lateral-raise", tier: 1, role: "accessory" },
          { move: "tricep-pushdown", tier: 2, role: "accessory" },
          { move: "cable-flyes", tier: 2, role: "accessory" },
          { move: "cable-oh-tricep-ext", tier: 3, role: "accessory" },
          { move: "cable-lateral-raise", tier: 3, role: "accessory" }
        ]
      },
      "rppl-pull": {
        name: "Pull", code: "B", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "bb-bent-row", tier: 1, role: "main" },
          { move: "weighted-pullup", tier: 1, role: "secondary" },
          { move: "seated-cable-row", tier: 1, role: "secondary" },
          { move: "face-pulls", tier: 1, role: "accessory" },
          { move: "bb-curls", tier: 2, role: "accessory" },
          { move: "db-hammer-curls", tier: 2, role: "accessory" },
          { move: "rear-delt-flyes", tier: 3, role: "accessory" },
          { move: "db-shrugs", tier: 3, role: "accessory" }
        ]
      },
      "rppl-legs": {
        name: "Legs", code: "L", goal: "$goal", warmup: "lower",
        exercises: [
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "romanian-deadlift", tier: 1, role: "secondary" },
          { move: "leg-press", tier: 1, role: "secondary" },
          { move: "lying-leg-curl", tier: 1, role: "accessory" },
          { move: "standing-calf-raise", tier: 2, role: "accessory" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "leg-extension", tier: 3, role: "accessory" },
          { move: "back-extension", tier: 3, role: "core" }
        ]
      }
    }
  },

  // ----- Body-part splits (v0.61, Jonny, Dec 21) -----
  // Pick my own only: the quiz never suggests them. The days answer changes how
  // soon a day comes round, never its moves or sets. askDays: Settings asks for
  // it before starting. thinDays: at this many days a week or fewer, the picker
  // says how long each muscle waits.

  "arnold": {
    id: "arnold",
    name: "Arnold Split",
    perWeek: "2 to 6 days a week",
    about: "Pairs chest with back and shoulders with arms. Six days a week trains everything twice.",
    askDays: true, thinDays: 2,
    cycle: ["arn-chest-back", "arn-delts-arms", "arn-legs"],
    alternates: [],
    days: {
      // One press on shoulder day, light on every goal and off Light: the front
      // delts pressed the day before. The leg curl splits squat and RDL to rest
      // the lower back.
      "arn-chest-back": {
        name: "Chest & Back", code: "A1", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "bb-flat-bench", tier: 1, role: "main" },
          { move: "seated-cable-row", tier: 1, role: "secondary", sets: 4 },
          { move: "db-incline-press", tier: 1, role: "secondary" },
          { move: "wide-lat-pulldown", tier: 1, role: "secondary" },
          { move: "cable-flyes", tier: 2, role: "accessory", sets: 2 },
          { move: "straight-arm-pulldown", tier: 2, role: "accessory", sets: 2 },
          { move: "face-pulls", tier: 3, role: "accessory", sets: 2 },
          { move: "plank", tier: 3, role: "core", reps: "30-60s" }
        ]
      },
      "arn-delts-arms": {
        name: "Shoulders & Arms", code: "A2", goal: "$goal", warmup: "upper",
        exercises: [
          { move: "db-lateral-raise", tier: 1, role: "accessory", sets: 4 },
          { move: "machine-shoulder-press", tier: 2, role: "secondary", reps: "10-12", rpe: "7" },
          { move: "reverse-pec-deck", tier: 1, role: "accessory" },
          { move: "db-curl", tier: 1, role: "accessory" },
          { move: "tricep-pushdown", tier: 1, role: "accessory" },
          { move: "incline-db-curl", tier: 2, role: "accessory", sets: 2 },
          { move: "cable-oh-tricep-ext", tier: 2, role: "accessory", sets: 2 },
          { move: "cable-lateral-raise", tier: 3, role: "accessory", sets: 2 },
          { move: "db-hammer-curls", tier: 3, role: "accessory", sets: 2 },
          { move: "crunch-machine", tier: 3, role: "core" }
        ]
      },
      "arn-legs": {
        name: "Legs", code: "A3", goal: "$goal", warmup: "lower",
        exercises: [
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "seated-leg-curl", tier: 1, role: "accessory" },
          { move: "romanian-deadlift", tier: 1, role: "secondary" },
          { move: "leg-extension", tier: 1, role: "accessory" },
          { move: "standing-calf-raise", tier: 2, role: "accessory" },
          { move: "reverse-crunch", tier: 2, role: "core" },
          { move: "leg-press", tier: 3, role: "secondary", sets: 2 },
          { move: "hip-adduction", tier: 3, role: "accessory", sets: 2 }
        ]
      }
    }
  },

  // Always muscle-building reps, whatever goal is picked: heavy 5s once a week
  // is the job this split does worst.
  "bro": {
    id: "bro",
    name: "Bro Split",
    perWeek: "5 days a week",
    note: "for muscle, not strength",
    about: "One muscle group a day. The most sets per muscle in a session, and the longest wait until its next one.",
    askDays: true, thinDays: 4,
    cycle: ["bro-chest", "bro-back", "bro-delts", "bro-arms", "bro-legs"],
    alternates: [],
    days: {
      "bro-chest": {
        name: "Chest", code: "S1", goal: "hypertrophy", warmup: "upper",
        exercises: [
          { move: "bb-flat-bench", tier: 1, role: "main" },
          { move: "db-incline-press", tier: 1, role: "secondary" },
          { move: "cable-flyes", tier: 1, role: "accessory" },
          { move: "machine-chest-press", tier: 2, role: "secondary", sets: 2 },
          { move: "reverse-crunch", tier: 2, role: "core" },
          { move: "standing-calf-raise", tier: 3, role: "accessory" }
        ]
      },
      "bro-back": {
        name: "Back", code: "S2", goal: "hypertrophy", warmup: "upper",
        exercises: [
          { move: "tbar-row", tier: 1, role: "main" },
          { move: "wide-lat-pulldown", tier: 1, role: "secondary" },
          { move: "seated-cable-row", tier: 1, role: "secondary" },
          { move: "straight-arm-pulldown", tier: 2, role: "accessory", sets: 2 },
          { move: "back-extension", tier: 2, role: "core" },
          { move: "db-shrugs", tier: 3, role: "accessory" },
          { move: "seated-leg-curl", tier: 3, role: "accessory" }
        ]
      },
      "bro-delts": {
        name: "Shoulders", code: "S3", goal: "hypertrophy", warmup: "upper",
        exercises: [
          { move: "db-shoulder-press", tier: 1, role: "secondary" },
          { move: "db-lateral-raise", tier: 1, role: "accessory", sets: 4 },
          { move: "reverse-pec-deck", tier: 1, role: "accessory" },
          { move: "cable-lateral-raise", tier: 2, role: "accessory" },
          { move: "hanging-leg-raise", tier: 2, role: "core" },
          { move: "face-pulls", tier: 3, role: "accessory", sets: 2 },
          { move: "seated-calf-raise", tier: 3, role: "accessory" }
        ]
      },
      "bro-arms": {
        name: "Arms", code: "S4", goal: "hypertrophy", warmup: "upper",
        exercises: [
          { move: "tricep-pushdown", tier: 1, role: "accessory" },
          { move: "cable-curl", tier: 1, role: "accessory" },
          { move: "cable-oh-tricep-ext", tier: 1, role: "accessory" },
          { move: "incline-db-curl", tier: 1, role: "accessory" },
          { move: "cg-bench-press", tier: 2, role: "secondary", rpe: "7" },
          { move: "db-hammer-curls", tier: 2, role: "accessory", sets: 2 },
          { move: "wrist-curl", tier: 3, role: "accessory", sets: 2 },
          { move: "crunch-machine", tier: 3, role: "core" }
        ]
      },
      "bro-legs": {
        name: "Legs", code: "S5", goal: "hypertrophy", warmup: "lower",
        exercises: [
          { move: "bb-back-squat", tier: 1, role: "main" },
          { move: "lying-leg-curl", tier: 1, role: "accessory", sets: 4 },
          { move: "romanian-deadlift", tier: 1, role: "secondary" },
          { move: "leg-press", tier: 1, role: "secondary" },
          { move: "leg-extension", tier: 2, role: "accessory" },
          { move: "standing-calf-raise", tier: 2, role: "accessory" },
          { move: "hip-thrust", tier: 3, role: "secondary", sets: 2 },
          { move: "hip-adduction", tier: 3, role: "accessory", sets: 2 }
        ]
      }
    }
  }

};

// ----- Building -----

// True when a program sets its own reps on every day, so the goal changes nothing.
function ownReps(p) { return p.cycle.every(id => p.days[id].goal !== '$goal'); }

// Days until a muscle's day comes round again at this many workouts a week.
function daysBetween(p, perWeek) { return Math.round(7 * p.cycle.length / perWeek); }

// Estimated minutes when a day doesn't give its own: fitted to PH-PPL's
// hand-set numbers (about 2.4 min a set plus half the rest).
function estimateMinutes(exercises) {
  let sets = 0, rest = 0;
  exercises.forEach(e => { sets += e.sets; rest += e.sets * e.rest; });
  return Math.round(2.4 * sets + rest / 120);
}

// ----- Small lifts (v0.53) -----
// A 5 lb (2.5 kg) step is a big jump on a 15 lb curl, and dumbbells come in
// 5 lb steps, so the step stays and the rep range widens instead: you earn the
// jump with reps first. MOVES[id].small says which lifts these are. This wins
// over the goal and over reps written on the slot, on every program, so the
// rule lives in one place. Kept as written: a range that already starts at 15
// or more (wrist curls at 15-20), and anything that isn't reps (seconds, to
// failure, max). "ea" / "each" stays on the end.
const SMALL_LIFT_REPS = { isolation: [12, 15], dumbbell: [8, 12] };

function smallLiftReps(moveId, reps) {
  const kind = typeof MOVES !== 'undefined' && MOVES[moveId] && MOVES[moveId].small;
  const range = kind && SMALL_LIFT_REPS[kind];
  if (!range) return reps;
  const m = /^\s*(\d+)(?:\s*[-\u2013]\s*(\d+))?(\s+(?:ea|each))?\s*$/.exec(String(reps == null ? '' : reps));
  if (!m) return reps;
  const lo = +m[1], hi = m[2] ? +m[2] : lo;
  if (lo >= 15 && hi > lo) return reps;
  return range[0] + '-' + range[1] + (m[3] || '');
}

// ----- Rest presets (v0.59) -----
// Settings > Rest between sets. Short is the rest written on the slots above,
// untouched. Recommended is the bottom of the researched range for that kind of
// lift, Long the top (Jonny, Dec 21). Seconds, [recommended, long]:
//   heavy     weighted compound, 6 reps or fewer. ACSM 2009: 3-5 min at 1-6RM,
//             "at least 2-3 min" on heavy core lifts; NSCA PTQ 10.1: 2-5 min.
//   compound  every other multi-joint lift. Singer 2024: a small muscle gain
//             past 60 s, nothing more to find past 90 s; ACSM 2009: 2-3 min on
//             core lifts for advanced lifters.
//   small     isolation, core, holds, carries, primers, and body-weight moves
//             at 12 or more reps. ACSM 2009 and NSCA: 1-2 min.
// Never less than the slot's own rest.
const REST_PRESETS = ["short", "recommended", "long"];
const REST_RANGES = { heavy: [120, 300], compound: [90, 180], small: [60, 120] };
// The multi-joint moves. A new one goes on this list; anything not on it rests as small.
const REST_COMPOUND = new Set([
  "bb-flat-bench", "bb-overhead-press", "incline-bb-press", "weighted-dips-a", "cg-bench-press", "db-incline-press",
  "db-bench-press", "db-shoulder-press", "machine-chest-press", "machine-shoulder-press", "explosive-pushup",
  "pike-pushup", "pushup", "bench-dip", "diamond-pushup", "archer-pushup",
  "bb-bent-row", "weighted-pullup", "chest-supported-row", "seated-cable-row", "wide-lat-pulldown",
  "neutral-lat-pulldown", "tbar-row", "db-row", "inverted-row", "pullup-bw", "chinup-bw",
  "bb-back-squat", "front-squat", "hack-squat", "leg-press", "romanian-deadlift", "conventional-deadlift", "hip-thrust",
  "bulgarian-split-squat", "walking-lunges", "db-reverse-lunge", "assisted-pistol-squat", "bw-squat", "single-leg-rdl",
  "bw-lunge", "step-up", "glute-bridge", "broad-jump", "burpee",
  "kb-swings", "kb-goblet-squat", "kb-press", "kb-row", "kb-floor-press", "kb-clean", "kb-reverse-lunge", "kb-getup", "kb-windmill"
]);

function restKind(ex) {
  if (!REST_COMPOUND.has(ex.id) || ex.isPrimer) return 'small';
  const m = /^\s*(\d+)(?:\s*[-\u2013]\s*(\d+))?/.exec(String(ex.reps == null ? '' : ex.reps));
  if (!m) return 'compound';   // to failure, max
  const lo = +m[1], hi = m[2] ? +m[2] : lo;
  const move = MOVES[ex.id] || {};
  if (lo >= 12) return move.weightMode === 'bw' ? 'small' : 'compound';
  // Low reps on a bell or at body weight are skill or balance work, not a near-max load.
  const loaded = move.weightMode !== 'bw' && (move.equip || []).indexOf('kettlebell') < 0;
  return loaded && hi <= 6 ? 'heavy' : 'compound';
}

// Seconds of rest after a set of ex on a preset. Cardio (rest 0) has none.
function restSeconds(ex, preset) {
  const own = ex.rest || 0;
  const i = REST_PRESETS.indexOf(preset) - 1;
  if (!own || i < 0) return own;
  return Math.max(own, REST_RANGES[restKind(ex)][i]);
}

// Minutes a preset adds to a day over its own estimate, which is built on Short.
// The timer runs between sets, not after the last one.
function restExtraMinutes(exercises, preset) {
  return Math.round(exercises.reduce((t, e) => t + (e.sets - 1) * (restSeconds(e, preset) - (e.rest || 0)), 0) / 60);
}

// goal: the goal picked in the quiz, used by days whose goal is "$goal".
function buildProgram(p, goal) {
  const goalOf = d => GOALS[d.goal === '$goal' ? (goal || 'general') : d.goal];
  const dayMeta = (id, alt) => {
    const d = p.days[id];
    const g = d && goalOf(d);
    if (!g) throw new Error('FORGE program: bad day ' + id);
    const meta = { id: id, name: d.name, type: g.type, label: d.label || g.label, color: d.color || g.color, code: d.code };
    if (alt) meta.advancesByDefault = !d.bonus;
    return meta;
  };
  const slot = (s, g) => {
    const r = g.roles[s.role];
    if (!r) throw new Error('FORGE program: no role called ' + s.role);
    const day = { tier: s.tier, sets: r.sets, reps: r.reps, rpe: r.rpe, rest: r.rest };
    ['sets', 'reps', 'rpe', 'rest'].forEach(k => { if (s[k] !== undefined) day[k] = s[k]; });
    day.reps = smallLiftReps(s.move, day.reps);
    if (s.role === 'primer') day.isPrimer = true;
    if (s.role === 'finisher') day.isFinisher = true;
    if (s.finisherProgression) day.finisherProgression = s.finisherProgression;
    if (s.tip) day.tip = s.tip;
    day.role = s.role;
    return [s.move, day];
  };
  const workout = (id, alt) => {
    const d = p.days[id];
    const g = goalOf(d);
    const w = { id: id, name: d.name, type: g.type, label: d.label || g.label };
    if (alt) w.code = d.code;
    w.goal = d.summary || g.summary;
    w.exercises = expandMoves(d.exercises.map(s => slot(s, g)));
    if (d.minutes) w.minutesBySize = Object.assign({}, d.minutes);
    else {
      const upTo = t => w.exercises.filter(e => e.tier <= t);
      w.minutesBySize = { light: estimateMinutes(upTo(1)), normal: estimateMinutes(upTo(2)), extended: estimateMinutes(upTo(3)) };
    }
    w.warmup = typeof d.warmup === 'string' ? WARMUPS[d.warmup] : d.warmup;
    // Key order as before v0.43 (the snapshot test compares JSON).
    return { id: w.id, name: w.name, type: w.type, label: w.label, ...(alt ? { code: w.code } : {}),
             goal: w.goal, minutesBySize: w.minutesBySize, warmup: w.warmup, exercises: w.exercises };
  };
  const workouts = {};
  const alternates = {};
  p.cycle.forEach(id => { workouts[id] = workout(id, false); });
  p.alternates.forEach(id => { alternates[id] = dayMeta(id, true); workouts[id] = workout(id, true); });
  return {
    programName: p.name,
    cycleDays: p.cycle.map(id => dayMeta(id, false)),
    alternates: alternates,
    workouts: workouts
  };
}

// ----- Which program this phone runs (v0.43) -----
// The choice lives in settings.program: { id, goal, days, experience }. No
// choice means PH-PPL: every phone that had data before v0.43 runs it, and
// app.js stamps that choice on first boot. A fresh phone sees the quiz.
const DEFAULT_PROGRAM = "ph-ppl";      // no choice saved (existing phones)
const SKIP_PROGRAM = { id: "fb3", goal: "general" };   // the quiz's Skip

// Reads settings the way Store does, before app.js loads (sandbox first).
function savedProgramChoice() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const sand = sessionStorage.getItem('forge_sandbox');
    const raw = sand ? JSON.parse(sand).settings : localStorage.getItem('forge_settings');
    const s = raw ? JSON.parse(raw) : null;
    return (s && s.program && PROGRAMS[s.program.id]) ? s.program : null;
  } catch (e) { return null; }
}

// Fills FORGE_DATA for a choice. Days of every other program are built too:
// workouts holds them after the active program's days, and allDays has their
// calendar entries, so history from a program you left still reads (calendar
// codes, colours, recaps). Moves that are only on another program's days join
// the library, so Add exercise and history keep them.
function applyProgram(choice) {
  const id = (choice && PROGRAMS[choice.id]) ? choice.id : DEFAULT_PROGRAM;
  const goal = (choice && GOALS[choice.goal]) ? choice.goal : 'general';
  const active = buildProgram(PROGRAMS[id], goal);
  const workouts = Object.assign({}, active.workouts);
  const allDays = {};
  active.cycleDays.forEach(d => { allDays[d.id] = d; });
  Object.values(active.alternates).forEach(d => { allDays[d.id] = d; });
  Object.keys(PROGRAMS).filter(k => k !== id).forEach(k => {
    const other = buildProgram(PROGRAMS[k], goal);
    other.cycleDays.concat(Object.values(other.alternates)).forEach(d => {
      if (!allDays[d.id]) allDays[d.id] = d;
    });
    Object.keys(other.workouts).forEach(w => { if (!workouts[w]) workouts[w] = other.workouts[w]; });
  });
  const onDays = {};
  Object.values(active.workouts).forEach(w => w.exercises.forEach(e => { onDays[e.id] = true; }));
  // v0.53: library moves follow the small-lift ranges too.
  const library = BASE_LIBRARY.map(e => { const r = smallLiftReps(e.id, e.reps); return r === e.reps ? e : Object.assign({}, e, { reps: r }); });
  library.forEach(e => { onDays[e.id] = true; });
  Object.keys(workouts).forEach(w => workouts[w].exercises.forEach(e => {
    if (onDays[e.id]) return;
    onDays[e.id] = true;
    const copy = Object.assign({}, e);
    delete copy.isPrimer; delete copy.isFinisher; delete copy.finisherProgression; delete copy.role;
    if (copy.tip !== MOVES[e.id].tip) copy.tip = MOVES[e.id].tip;
    library.push(copy);
  }));
  Object.assign(FORGE_DATA, active, {
    workouts: workouts,
    allDays: allDays,
    library: library,
    program: { id: id, goal: goal, name: PROGRAMS[id].title || PROGRAMS[id].name }
  });
  return FORGE_DATA.program;
}

const BASE_LIBRARY = FORGE_DATA.library;
applyProgram(savedProgramChoice());
