// The app version shown in the UI and its change log. Kept equal to
// package.json's version by a test; bump both when releasing.
(function (root, info) {
  if (typeof module === 'object' && module.exports) module.exports = info;
  else root.ZetaproVersion = info;
})(typeof self !== 'undefined' ? self : this, {
  version: '1.16.0',
  changes: [
    {
      version: '1.16.0',
      date: '2026-12-01',
      items: [
        'Leaderboard scores for Classic and the Daily are now checked before they post: each round is replayed on a Zetapro server, so a score can no longer be typed in or scripted.',
        'For that check, if you are signed in and on the leaderboard, the time each answer and key press took in those rounds is sent along with the round. Nothing is sent for guests, drills or the Arcade.',
        "If the check can't be reached when a round starts, Zetapro says so when the round ends: the round still counts in your stats, it just isn't posted.",
      ],
    },
    {
      version: '1.15.1',
      date: '2026-12-01',
      items: [
        'Deleting a game now takes its score off the leaderboard: your best remaining score is posted in its place. Daily scores stay as they are.',
        'With Zetapro open in two tabs, a game saved in one is no longer lost when the other saves, and the other tab catches up on its own.',
        'The website now counts page visits with Cloudflare Web Analytics. It sets no cookies and does not identify you, and the Windows app counts nothing.',
      ],
    },
    {
      version: '1.15.0',
      date: '2026-11-18',
      items: [
        "Smart drill aims closer: it leans toward the exact patterns you're slow on, like 7 × …8 or carrying 8 + 7, while three problems in ten stay random.",
        "Drills stay inside your number ranges, even for types your ranges rarely make. If your ranges can't make a type at all, the drill tells you as it starts.",
        'Results: the buttons are now just "Challenge" and "Copy image", which copies the picture on phones too.',
        'Signing in with Google now says zetapro.app instead of a long Firebase address.',
        'On phones, messages use the full width of the screen and stay clear of the number pad.',
      ],
    },
    {
      version: '1.14.0',
      date: '2026-11-18',
      items: [
        'Challenge a friend is easier to find: after a standard Classic round, a Challenge panel in your results sends them the exact same problems.',
        "Challenge friends on the Daily: send your score from the Today card or your Daily results. A friend who hasn't played that Daily yet plays it as their Daily, with your score to beat.",
      ],
    },
    {
      version: '1.13.0',
      date: '2026-11-18',
      items: [
        "Windows: the minimize, maximize and close buttons take on your theme's colors again.",
        'Easier-to-read colors: the combo and streak counters, and the text on green and red badges, now suit every theme.',
        'If saving fails (a backup, an import, undo, deleting games, signing out), Zetapro now tells you instead of failing silently.',
        'The leaderboard keeps working even if someone posts a bad entry.',
        'Play: the Classic card lines up with Today again.',
        'Behind the scenes: cleaner code and more tests.',
      ],
    },
    {
      version: '1.12.0',
      date: '2026-11-18',
      items: [
        'Challenge a friend: after a standard Classic round, send a link that deals them the exact same problems. Their results show who won, with a button to challenge back.',
        'Share image: turn a Classic result into a picture for posts and stories.',
        'Phones: the welcome is a small bar that leaves Start free, the problem is bigger above the keypad, and tapping a box no longer zooms the page.',
        '14 new themes (52 in all), and every theme checked for contrast and for right and wrong colors that stay distinct with color blindness.',
        'The Windows download is now an installer that adds shortcuts and opens Zetapro.',
      ],
    },
    {
      version: '1.11.6',
      date: '2026-11-18',
      items: ['The Windows download button at the top right is now just a download icon and the Windows logo.'],
    },
    {
      version: '1.11.5',
      date: '2026-11-18',
      items: [
        'zetapro.app opens straight to Play.',
        'On a computer, a Download for Windows button sits at the top right, next to your account.',
      ],
    },
    {
      version: '1.11.4',
      date: '2026-11-15',
      items: [
        'Balloon no longer tells you where a balloon you cashed in would have popped.',
        'Balloon results show, for each color, how many pumps it takes to pop on average. Which color is the risky one is still drawn at random every game.',
      ],
    },
    {
      version: '1.11.3',
      date: '2026-11-15',
      items: [
        'Balloon bests and its leaderboard start fresh, because the new balloons score on a smaller scale. Your older Balloon games are still in "Manage data".',
      ],
    },
    {
      version: '1.11.2',
      date: '2026-11-14',
      items: [
        'Balloon pops much sooner: balloons now come in three colors that stretch to 8, 16 or 32 pumps, and which color is which changes every game. The first two pumps are always safe, and a game is 15 balloons.',
        'Balloon results show, for each color, how far it stretched, the best stop and where you stopped.',
        'Game sounds are on to start with. The "Sound on" button in a game still turns them off.',
      ],
    },
    {
      version: '1.11.1',
      date: '2026-11-12',
      items: ['"80 in 8" is back in the Arcade, at the top of the list.'],
    },
    {
      version: '1.11.0',
      date: '2026-11-12',
      items: [
        'The OA tab is now the "Arcade", and no trading firm is named anywhere in Zetapro. "80 in 8" sits next to "Start" on Play.',
        "Leaderboard nicknames are unique: no two players can share one. If yours is already taken, you'll be asked to pick another.",
        'Beat the Odds walks you through each solution step by step, names the mistake behind a wrong answer, and pictures the dice, cards and coins. Two new hard question types.',
        'NumberLogic shows the numbers as tiles and builds the pattern under them when you check an answer, and every question now has exactly one right answer.',
        'Likelihood-list: rank on a clear ladder, then watch the true order and chances appear. Three new kinds of scenario.',
        'Intervals: see your range on a number line with its score as you type, then where the answer landed.',
        'Orderbooks: trade from the keyboard, see your cash on each card, watch the answer play out step by step, and try new chain puzzles.',
        'Zap-N feels livelier: the balloon inflates and bursts, Code Compare shows exactly which character you missed, and every game ends with a full review.',
        "The old address now always takes you to zetapro.app, bringing along any games saved only in that browser (you confirm before they're added).",
        '"Random" is its own button next to "Auto".',
        'The home page shows Zetapro in different themes, types its name, and has larger text on phones.',
      ],
    },
    {
      version: '1.10.1',
      date: '2026-11-11',
      items: [
        'The browser app now lives at zetapro.app/web (zetapro.app/app still takes you there), and "Download for Windows" downloads the app straight away.',
        'The drifting math card shows on every wide window, in the browser too, not only on tall screens.',
        'Tidier spacing in "Account & sync".',
      ],
    },
    {
      version: '1.10.0',
      date: '2026-11-11',
      items: [
        'Zetapro has its own address: zetapro.app. The old link still works, and if you played there without signing in, "Move my games" brings your games along in one click.',
        'Themes: eight in the menu (two light, two mid-tone, four dark) and 30 more under "More themes", with a live preview as you point at each one. "Random" next to "Auto" picks one for you.',
        'Trouble problems are now part of "Smart drill": it mixes in problems you slipped on in the last two weeks, and they drop off after two clean answers. No more due counts.',
        'On wide windows, the Play page has a calm card of drifting math symbols.',
        'A simpler front page, a short welcome for first-time players, and an optional six-step tour (account menu → "Take the tour").',
        '"What\'s new" shows the latest update; earlier ones fold away below it.',
      ],
    },
    {
      version: '1.9.0',
      date: '2026-11-11',
      items: [
        'Color themes: Paper, Rose, Lavender, Midnight, Forest and Ember, plus two high-contrast themes, in the account menu next to "Auto", "Light" and "Dark". The logo and progress bars follow your theme.',
        'The score chart fits your whole history: every game, from your lowest score to a little above your best, in steps of 5. Switch to "Full" for the range from zero.',
        'On Play, the "Record" and "This week" cards line up.',
      ],
    },
    {
      version: '1.8.1',
      date: '2026-11-11',
      items: [
        'The top menu is centered on the window again on Windows; it sat a little left to make room for the window buttons.',
      ],
    },
    {
      version: '1.8.0',
      date: '2026-11-11',
      items: [
        'A calmer, simpler layout: one account menu, Classic settings tucked under "Customize", fewer cards on Play, folded Stats sections and compact OA tiles.',
        'Sign in with Google everywhere, including the Windows app, which finishes in your browser. Passwords are retired: if you used one before, sign in once and choose "Link Google".',
      ],
    },
    {
      version: '1.7.1',
      date: '2026-11-10',
      items: [
        'Fits any window size: snap Zetapro to half, a third or a quarter of the screen and every page and game keeps its main button in view.',
        'A cleaner window on Windows: the top bar replaces the old white title bar and matches light and dark themes, with slimmer scrollbars.',
      ],
    },
    {
      version: '1.7.0',
      date: '2026-11-10',
      items: [
        'Much faster with a long history: Play, Drill and Stats redraw almost instantly, the first visit to Stats is about three times quicker, and the app opens faster, most of all on phones.',
        'Sturdier saving and sync: desktop saves survive power cuts and locked files, phone saves no longer get stuck, syncs do less repeat work, and phone updates arrive reliably.',
        'Better OA questions: in NumberLogic the right answer can be any of the five options, and Beat the Odds no longer offers impossible or 0%/100% options.',
        'Trouble problems stay until you review them, and "slow" means slow for you at the time.',
        'Fixes: Enter during the 3-2-1, in a Goal box (an empty box now keeps your goal) and in the sign-in dialog; a hardware keyboard with the on-screen pad; held keys or double-clicks answering twice; holding Space in Balloon; and quitting at Quick play game over, which now counts.',
        'Leaderboard: joining, renaming and leaving are much faster. Screen readers hear answer feedback in the OA games, and quick taps no longer zoom on phones.',
      ],
    },
    {
      version: '1.6.0',
      date: '2026-11-09',
      items: [
        'Quick play: a casual way to practice every OA module. You get three lives, combos for answers in a row, a speed bonus, and a clock that gets faster as you level up. Your best shows on the OA page. Test mode is unchanged.',
        'The Zap-N games have a little more life: floating points, a streak counter in Code Compare, and optional sound effects.',
      ],
    },
    {
      version: '1.5.0',
      date: '2026-11-06',
      items: [
        'Skill levels: Stats shows a level for each operation and problem type from your recent speed (level 6 is fast enough for a Classic score of 60–69). Results tell you when one goes up, and Stats lists the types closest to their next level.',
        'Weekly goal: pick how many days a week you want to practice (3 by default, or "Off"). A new "Practice" card on the Play page shows this week against it, with a short recap of last week.',
        'Trouble problems come back on a schedule: the day after a slip, then 3 and 7 days later, and retire after three clean reviews on separate days. The Drill page shows how many are due today.',
        'Next up: the Play page suggests one thing to practice, with the reason.',
        'Leaderboards open on Classic, and Classic and 80 in 8 scores now post as soon as the round ends.',
      ],
    },
    {
      version: '1.4.0',
      date: '2026-11-06',
      items: [
        'Leaderboards: see where you rank on the Daily Challenge, Classic, 80 in 8 and every OA module, this week and all time. Anyone can view them.',
        'Join once with a nickname and it follows your account to every device. Your best scores post after each round, and your email is never shown. Leaving removes your scores.',
      ],
    },
    {
      version: '1.3.4',
      date: '2026-11-01',
      items: [
        'Intervals: a range that holds the answer but starts at 0 now says "Contained" and explains why it scores 0, instead of "Missed".',
        'Intervals: "greater than" questions no longer ask for counts close to zero, which no sensible range could score.',
      ],
    },
    {
      version: '1.3.3',
      date: '2026-11-01',
      items: [
        "Full OA practice: take every module in the real test's order, with breaks between stages as long as you like. A closing report rates each module and lists your biggest point losses, each with what to practice.",
      ],
    },
    {
      version: '1.3.2',
      date: '2026-11-01',
      items: [
        'Every OA module is recalibrated to the real test\'s difficulty, leaning hard: "pick the closest" answers in Beat the Odds, a harder NumberLogic tier, chart and graph questions in Likelihood-list, big grids, coin tables and trends in Intervals (45 s each), 6–8 card Orderbooks boards, and tougher Zap-N games.',
        "Stats → OA: hover a module's trend to see each recent test as a point, with its date, score and time taken.",
      ],
    },
    {
      version: '1.3.1',
      date: '2026-10-31',
      items: [
        'Stats has a "Classic" / "OA" switch. OA shows every module\'s scores and trend, your weakest topics across all rounds, and lets you reopen any past round\'s review.',
        'The OA tab now sits right after Play.',
      ],
    },
    {
      version: '1.3.0',
      date: '2026-10-31',
      items: [
        'New OA tab: practice for every part of a trading-firm online assessment. Beat the Odds, NumberLogic, Likelihood-list, Intervals, Orderbooks and the Zap-N games, each with a timed Test mode and a Learn mode that explains every answer.',
        'Daily Challenge: one shared 120-second set a day. Your first try counts, and "Copy result" shares your score without spoilers.',
        'A practice calendar and streak on the Play page.',
        'Press Tab to restart a round instantly. Results now show how far you were from your best.',
        'On phones, "Start" is on the first screen of the Play page.',
        '"Classic" is now the one name for the Zetamac-style mode. "Manage data" puts backups first and bulk deletes last.',
      ],
    },
    {
      version: '1.2.1',
      date: '2026-10-25',
      items: [
        'Safer sync: a device that loses its saved games now downloads them again instead of removing them from your account.',
        'Signing out can also clear this device, for shared phones and computers. Your games stay in your account.',
        'Typing in the account dialog is no longer interrupted when a sync finishes.',
      ],
    },
    {
      version: '1.2.0',
      date: '2026-10-25',
      items: [
        'Sign in with Google or email to sync your games across devices: no GitHub tokens needed.',
        'Syncing is now instant and only sends what changed.',
        'Export and import a backup file of all your games (under "Manage data").',
        'The Windows app signs in with email and password; add a password to a Google account in the browser version.',
      ],
    },
    {
      version: '1.1.0',
      date: '2026-10-25',
      items: [
        'On-screen number pad on phones: no more keyboard popping up over the problem.',
        'Optional 3-2-1 countdown before a round, and the timer turns red for the last 10 seconds.',
        'Undo after deleting games, and restore games from any earlier synced version.',
        'Results show how you did against your recent average and your goal.',
        'Clearer wording: "Slowdown" instead of "Cost".',
        'Tabs sit at the bottom of the screen on phones.',
        'The Windows app tells you when a new version is out.',
      ],
    },
    {
      version: '1.0.0',
      date: '2026-10-24',
      items: [
        'Zetamac-style game with per-type stats, factor map, mistake patterns and trouble problems.',
        'Smart, trouble and custom drills, with smart drill stats and pace tracking.',
        '80 in 8 with net scoring and per-type stats.',
        'Goals, sync across devices through a private GitHub repo, and a phone app.',
      ],
    },
  ],
});
