/** Every spoken line in the game. Recordings live in public/audio/voice/<voice>/<id>.mp3 (made by tools/voices.mjs); the text is the subtitle. */
export const GUARD_LINES = {
  suspicious: ["Who's there?", 'Hello? Somebody there?', 'Did you hear that?', 'Something moved over there.'],
  contact: ['There he is! Open fire!', 'Contact! Contact!', 'Intruder! Shoot him!', 'I see him! Over there!'],
  taunt: ["Come out! You've got nowhere to go!", "He's pinned down!", 'Flank him! Go, go!', 'Keep his head down!'],
  search: ['Where did he go?', 'Spread out. Check the corners.', "He can't be far.", 'Check behind the containers.'],
  clear: ['Must have been nothing.', 'All clear. Back to your post.', 'Rats. Just rats.'],
  body: ['Man down! Man down!', "He's dead! Somebody's in here!"],
  hit: ["Argh! I'm hit!", 'Ugh! Taking fire!', 'Aargh!'],
  alarm: ['All units, we have an intruder!'],
  alarmRun: ["Cover me! I'm going for the alarm!", 'Somebody hit that alarm!'],
  panelDead: ["The alarm's dead! He cut the wires!"],
  grenade: ['Grenade out!', 'Throwing a frag!'],
  lure: ['What was that?', 'Check that noise.'],
  pair: ["You, with me. Let's check it out.", 'Two of us. Stay close.'],
  report: ['I saw someone by the containers!', 'I heard footsteps over here!', 'There was a shot! This way!', "There's somebody in the yard!"],
  checkin: ['All posts, radio check.', 'Post four, all quiet.', 'Nothing to report.'],
  missed: ["Post three isn't answering. Go find him.", 'He missed his check in. Something is wrong.'],
  power: ["Power's out! Someone check the fuse box.", "Lights are down. I'm on it."],
  chat: ['Cold out here tonight.', 'When does this shift end?', 'Quiet tonight. Too quiet.', 'You got a cigarette?', 'I swear I saw something by the fence.'],
} as const;
export type BarkKind = keyof typeof GUARD_LINES;

/** Mission control. Key = file name. */
export const JOHN_LINES = {
  intro: "Rafe, you're in. Watchtower snipers, guards inside, alarm boxes on the walls. Check your map, and move quiet.",
  fresh: 'Fresh insertion. Cameras first, codes second, then the East Bay computer.',
  restore: 'Uplink restored. Stay sharp, Rafe.',
  cameras: 'Cameras are down. Now get the ignition codes from the dispatch center.',
  codes: 'Good, you have the codes. Get to the terminal in the East Bay, next to the truck, and type END.',
  end: "It's running. Three minutes. They know where you are, and they're coming. Hold that bay!",
  two: "Two minutes left! They're flanking from the barracks!",
  ninety: 'Ninety seconds! Hold the East Bay!',
  fortyfive: 'Forty-five seconds! Last push, drop them fast!',
  fifteen: 'Fifteen seconds! Nearly there!',
  live: "That's it, we're live! The truck is unlocked. Get in, and get out!",
  truck: "Engine's hot! Go, go! Straight through the east gate!",
  snipers: 'All snipers down. The high ground is yours.',
  power: "Power's out in that sector. Lights and cameras are dead, but they'll send someone to fix it.",
  cut: 'Nice work. No more reinforcements are coming.',
  m2_intro: "Same yard, Rafe, but it's night, and the rain will cover your footsteps. Take the shipping manifest, plant two charges, and get out by the docks.",
  m2_manifest: "That's the manifest. Now plant the charges. One on the fuel tanks, one on the crane.",
  m2_one: 'First charge is set. One more.',
  m2_both: 'Both charges are set. Get to the docks. The boat is waiting.',
  m2_out: "I see you. Get on board, and don't look back.",
  m2_fresh: 'Fresh insertion. Manifest first, then the two charges, then the docks.',
} as const;
export type JohnLine = keyof typeof JOHN_LINES;
export const VOICES = 4;
