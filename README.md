# god-mode-civ7-mod (Max Command)

A learning-project Civilization VII mod. One button, "Max Command," that:

1. Maxes every promotion on every commander unit (`UNIT_ARMY_COMMANDER`,
   `UNIT_FLEET_COMMANDER`, `UNIT_SQUADRON_COMMANDER`, `UNIT_CARRIER_COMMANDER`,
   `UNIT_AERODROME_COMMANDER`) the human player owns. In Civ7 only commanders
   have promotion trees — regular units get stronger by being part of a
   leveled-up commander's army, not individually.
2. Assembles each commander's army by calling the same
   `UNITCOMMAND_PACK_ARMY` command the base game's own "Assemble Army" button
   uses, gathering eligible adjacent units onto the commander.

No game-data XML is touched — this is a pure UI/script mod.

## How it works

All logic lives in [`ui/max-command/max-command-panel.js`](ui/max-command/max-command-panel.js):

- `maxPromotions(commanderID)` grants XP (`Units.changeExperience`) then
  loops the commander's promotion tree (`GameInfo.UnitPromotionClassSets` /
  `UnitPromotionDisciplines` / `UnitPromotionDisciplineDetails`), buying every
  node it can via `Game.UnitCommands.sendRequest(..., UnitCommandTypes.PROMOTE, ...)`
  until nothing more is purchasable.
- `runMaxCommand()` finds the local player's commanders
  (`player.Units.getUnitIds()` filtered to `unit.isCommanderUnit`), maxes
  each one's promotions, then sends `UNITCOMMAND_PACK_ARMY` for it.

This algorithm is ported from the real, working `carlos-cheat-menu` Steam
Workshop mod's promotion-maxing logic; the army-assembly call mirrors the
base game's own `army-panel.js` "Assemble Army" button.

## Installing locally for testing

```bash
ln -s /Volumes/T7/dev/god-mode-civ7-mod \
  ~/Library/"Application Support"/"Civilization VII"/Mods/god-mode-civ7-mod
```

Then launch Civ VII, open the in-game "Additional Content" mod manager, and
enable `god-mode-civ7-mod`.

To check whether the game discovered/parsed it without launching a game:

```bash
sqlite3 -readonly ~/Library/"Application Support"/"Civilization VII"/Mods.sqlite \
  "SELECT ModId, Version, Disabled FROM Mods WHERE ModId='god-mode-civ7-mod';"
```

`console.log`/`console.error` output from this mod lands in
`~/Library/Application Support/Civilization VII/Logs/UI.log`.

## Known unknowns (to confirm by testing in-game)

- **Whether the button actually appears on screen.** Nothing calls
  `ContextManager.push` or injects into an existing dock yet — the panel
  self-mounts by appending itself to `document.body` when the script loads.
  If it doesn't show up, this is the first thing to fix.
- **The `fs://game/...` content path.** `max-command-panel.js` references
  `fs://game/god-mode-civ7-mod/ui/max-command/max-command-panel.html`, using
  our own mod id. The one real reference mod we found that does this
  (`drongos-cheat-panel`) oddly uses `base-standard` in that path instead of
  its own mod id — unclear if that's required or an artifact of how it was
  built. If the panel's content doesn't render, try mirroring that instead.
- **`UNITCOMMAND_PACK_ARMY`'s exact gather radius.** The game's own tooltip
  says "adjacent," but the precise rule is compiled into the native engine,
  not exposed in any data file.

## Explicitly out of scope (for now)

- Auto-recruiting a commander if the player has none — the button just logs
  and does nothing in that case.
- Reaching across the map to pull in distant units — `PACK_ARMY` only
  gathers what's adjacent to each commander.
