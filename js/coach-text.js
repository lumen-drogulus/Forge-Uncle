// FORGE: coaching wording (v0.55)
// ============================================
// Every word the coaching pop-ups and the welcome-back card show lives here,
// so wording can change without touching js/app.js. Approved by Jonny on
// Dec 19, 2026 from the mockup (forge/coaching-copy.md in the project files).
// Rules: no em dashes, never a count of days away, suggest only (the lifter
// always chooses). Weights come in already formatted with their unit
// ("195 lb", "BW+25 lb").

const COACH_TEXT = {

  // ----- 1. Welcome back: on opening the app after time away -----
  welcome: {
    tag: 'Welcome back',
    title: 'Good to see you',
    body1: 'Coming back is the hardest rep there is, and you just did it.',
    body2: 'Your weights are right where you left them. Start there. If a first set feels heavy, you\u2019ll get the option to ease in.',
    next: (day, min) => `Up next \u00b7 ${day}${min ? ` \u00b7 ~${min} min` : ''}`,
    go: 'Let\u2019s go'
  },

  // ----- A workout left open: on coming back hours after the last set (v0.61.3) -----
  stale: {
    tag: 'Still open',
    title: 'Done with this one?',
    body: (day, date, time) => `Your last set of ${day} was ${date} at ${time}.`,
    finish: (time) => `Finish it at ${time}`,
    finishSub: (date) => `Saves it for ${date}, without the hours since`,
    keep: 'Keep going',
    keepSub: 'The time away isn\u2019t counted'
  },

  // ----- 2. First set missed: suggest down -----
  down: {
    tag: 'First set',
    tagLater: (n) => `Set ${n}`,   // v0.60: a later set at the top weight
    title: 'Want to ease in?',
    body: (got, target, weight) => `${got} of ${target} at ${weight}. Some days the bar is just heavier. Pick one for the rest of this exercise, or keep going as planned.`,
    bodyBw: (got, target) => `${got} of ${target} reps. Some days are just heavier. Pick one for the rest of this exercise, or keep going as planned.`,
    lighter: (to) => `Drop to ${to}`,
    // kind: 'bar', 'dumbbells', 'added' or 'assist' (dips, pull-ups) or anything else
    lighterSub: (target, kind) => `Same ${target} reps, ${kind === 'bar' ? 'lighter bar' : kind === 'dumbbells' ? 'lighter dumbbells' : kind === 'added' ? 'less added weight' : kind === 'assist' ? 'more assist' : 'lighter weight'}`,
    fewerReps: (reps) => `Aim for ${reps} reps`,
    fewerRepsSub: (weight) => weight ? `Stay at ${weight}` : 'Same sets',
    fewerSets: (n, of) => `Do ${n} sets, not ${of}`,
    fewerSetsSub: 'Same weight and reps',
    why: 'Clean reps at a lighter weight build more than grinding out misses, and they\u2019re how you work back up.',
    keep: (weight, target) => weight ? `Keep ${weight} \u00d7 ${target}` : `Keep ${target} reps`
  },

  // ----- 3. Two sessions on target: suggest up (ACSM 2-for-2) -----
  up: {
    tag: 'Ready for more',
    title: 'Time to add weight',
    body: (reps, weight) => `Two sessions in a row you hit all ${reps} reps on every set at ${weight}. That\u2019s the signal.`,
    bodyRange: (top, weight) => `Two sessions in a row you hit ${top} on every set at ${weight}. That\u2019s the signal.`,
    // v0.60: the offer came from the top set, with lighter sets after it.
    bodyTop: (reps, weight) => `Two sessions in a row you hit ${reps} reps at ${weight}, your heaviest set. That\u2019s the signal.`,
    bodyTopStrength: (reps) => `Two sessions in a row you hit ${reps} reps at body weight, your heaviest set. On a strength day, the next step is a little weight, not more reps.`,
    why: 'Progressive overload: your muscles adapt to what you ask of them, so asking a little more is how strength keeps growing.',
    barNote: (to, perSide, unit) => `${to} is the bar plus ${perSide} ${unit} a side.`,
    yes: (to) => `Go to ${to}`,
    no: (from) => `Stay at ${from}`,
    // Dips and pull-ups at body weight: one more rep, not more weight.
    titleBw: 'Time for one more rep',
    bodyBw: (reps) => `Two sessions in a row you hit ${reps} on every set. That\u2019s the signal.`,
    yesBw: (reps) => `Aim for ${reps} reps`,
    noBw: (reps) => `Stay at ${reps}`,
    // Dips and pull-ups at body weight on a strength day (power goal, low rep
    // target): a little weight, not more reps. Rule approved by Jonny Dec 19;
    // these words follow section 3 and he hasn't seen them yet.
    bodyStrength: (top) => `Two sessions in a row you hit ${top} on every set. On a strength day, the next step is a little weight, not more reps.`,
    noteStrength: 'A dip belt works, or hold a dumbbell between your feet.',
    yesStrength: (step) => `Add ${step}`,
    noStrength: 'Stay at bodyweight'
  },

  // ----- 4. Three sessions stuck: suggest a rebuild -----
  deload: {
    tag: 'Plateau',
    title: 'Every lifter hits one',
    body: (weight) => `Three sessions at ${weight} without adding a rep. That\u2019s a plateau, not a setback, and it has a known fix.`,
    why: (weight) => `A short step back lets you recover, clean up your reps and come at ${weight} fresh. It\u2019s the standard way through a stall.`,
    note: 'About 10% lighter. You climb back from there, one step at a time.',
    yes: (to) => `Rebuild from ${to}`,
    no: (from) => `Stay at ${from}`
  },

  // ----- The short line over the weight box once a pop-up is answered -----
  note: {
    topSet: (w, reps) => `Your top set: ${w} \u00d7 ${reps}. Beat it`,   // v0.60
    upTaken: (to, lo, hi) => hi > lo ? `Up to ${to}. Aim for ${lo} reps and build from there` : `Up to ${to}. Same ${lo} reps`,
    repTaken: (reps) => `Aim for ${reps} reps today`,
    deloadTaken: (to) => `Rebuilding from ${to}. Climb back one step at a time`
  },

  // ----- 7. Last time card: drop sets after the working sets -----
  lastTime: {
    drop: (w, reps) => `+ drop: ${w} \u00d7 ${reps}`,
    drops: (n) => `+ ${n} drops`
  },

  // ----- Web testing: the feedback reminder at the end of a workout (v0.61.4) -----
  // Shows only while FORGE_CONFIG.feedbackEmail has an address. Change any word
  // here freely; the questions number themselves. They match the ones in the
  // welcome email. Keep them short: some mail apps cut a link past about 2,000
  // characters, and tests/v0614.spec.js fails before it gets there.
  feedback: {
    tag: 'You\u2019re testing FORGE',
    remind: 'Send your feedback while it\u2019s fresh.',
    button: 'Email feedback',
    how: 'Opens an email with the questions filled in. You see all of it before you send it.',
    backup: 'Nothing opened? The questions are in your welcome email too. Send your answers to:',
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'Hold to copy',   // the phone said no: the address is selected instead

    subject: (day, version) => `FORGE feedback: ${day} (${version})`,
    intro: 'One line each is plenty, and "nothing" is a fine answer.',
    // phone: 'iPhone', 'iPad', 'Android', or '' when the app can't tell.
    questions: (phone) => [
      phone ? `FORGE detected that your phone is an ${phone}. Is that correct, and which model is it?`
            : 'Which phone do you have, iPhone or Android, and which model is it?',
      'How long have you been lifting?',
      'Setting it up: was anything unclear before you got to your first workout?',
      'During the workout: where did you get stuck or confused? Which screen, what did you tap, and what did you expect?',
      'Did anything look broken, hard to read or slow?',
      'Would you use it for your next workout? Why or why not?',
      'Now that you have finished a workout, which features surprised you, or were you really glad the app had? Why?'
    ],
    outro: 'Screenshots help a lot if something looks wrong. Be blunt.',
    filled: 'Filled in by the app:',
    facts: (version, day, moves, sets, min) => `FORGE ${version}, ${day}, ${moves}, ${sets}${min ? `, ${min} min` : ''}`
  },

  // ----- Settings: smallest plate -----
  plates: {
    label: 'Smallest plate',
    help: (pair, unit) => `The lightest plates you can load, in pairs. Barbell suggestions stay on weights you can make with them, so the smallest barbell jump is ${pair} ${unit}. Dumbbells and machines keep their usual steps, and a weight you type is kept as you typed it.`
  }
};

if (typeof window !== 'undefined') window.COACH_TEXT = COACH_TEXT;
