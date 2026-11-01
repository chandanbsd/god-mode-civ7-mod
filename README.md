# god-mode-civ7-mod (Max Command)

A learning-project Civilization VII mod. One button, "Max Command," that:

1. Maxes every promotion on every commander unit (`UNIT_ARMY_COMMANDER`,
   `UNIT_FLEET_COMMANDER`, `UNIT_SQUADRON_COMMANDER`, `UNIT_CARRIER_COMMANDER`,
   `UNIT_AERODROME_COMMANDER`) the human player owns. In Civ7 only commanders
   have promotion trees — regular units get stronger by being part of a
   leveled-up commander's army, not individually.
2. Upgrades every unit to its current tier (e.g. Warrior → Swordsman) via
   `UNITCOMMAND_UPGRADE_ARMY` (commanders — upgrades everything packed inside
   them in one call) and `UNITCOMMAND_UPGRADE` (standalone units). Still
   gated by the game's own rules — a unit only upgrades if its successor is
   researched and the player can afford it.
3. Assembles each commander's army by calling the same
   `UNITCOMMAND_PACK_ARMY` command the base game's own "Assemble Army" button
   uses, gathering eligible adjacent units onto the commander.

No game-data XML is touched — this is a pure UI/script mod.

## How it works

All logic lives in [`ui/max-command/max-command-dock-button.js`](ui/max-command/max-command-dock-button.js):

- `maxPromotions(commanderID)` grants XP (`Units.changeExperience`) then
  loops the commander's promotion tree (`GameInfo.UnitPromotionClassSets` /
  `UnitPromotionDisciplines` / `UnitPromotionDisciplineDetails`), buying every
  node it can via `Game.UnitCommands.sendRequest(..., UnitCommandTypes.PROMOTE, ...)`
  until nothing more is purchasable.
- `upgradeAllUnits(player)` runs two phases (commanders via
  `UNITCOMMAND_UPGRADE_ARMY`, everyone else via `UNITCOMMAND_UPGRADE`), each
  in passes of "try everyone, stop when a pass sends zero requests" — a unit
  that just upgraded can immediately become eligible for the next tier, so
  one pass isn't always enough.
- `runMaxCommand()` finds the local player's commanders
  (`player.Units.getUnitIds()` filtered to `unit.isCommanderUnit`), maxes
  each one's promotions, runs the upgrade pass across all units, then sends
  `UNITCOMMAND_PACK_ARMY` for each commander.
- `MaxCommandDockDecorator` adds a button (a gold star icon) to the game's
  existing bottom dock via `Controls.decorate('panel-sub-system-dock', ...)`,
  the same technique the real `drongos-cheat-panel` mod uses for its own dock
  button. The dock's `addButton({ callback, ... })` fires `runMaxCommand()`
  on click.

The promotion-maxing and upgrade-all algorithms are ported from the real,
working `carlos-cheat-menu` Steam Workshop mod (`applyCommanderPoints` and
`upgradeAllUnits` respectively); the army-assembly call mirrors the base
game's own `army-panel.js` "Assemble Army" button.

### What we tried first, and why it didn't work

The first version of this mod registered a custom `Panel` component via
`Controls.define(...)` and tried to mount it by directly doing
`document.createElement('panel-max-command')` +
`document.body.appendChild(...)`. It installed and parsed cleanly (confirmed
via `Mods.sqlite` and `Modding.log`), but in-game testing showed **zero**
console output from our script anywhere in `UI.log` — meaning it either
never ran or never actually attached to anything visible.

Reading `drongos-cheat-panel`'s full source (not just excerpts) showed the
real pattern: this UI framework doesn't support wiring up a screen via plain
DOM manipulation. Registered `Panel` components get mounted through
`ContextManager.push(tagName, options)`, triggered by a hotkey or a dock
button — never by `appendChild`. Since we only need one always-present
button (not a whole toggleable screen), we dropped the `Panel`/HTML file
entirely and instead decorate the existing dock panel directly — fewer
moving parts than replicating `ContextManager.push`, and it's the exact
proven mechanism the reference mod itself uses for its own dock button.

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

- **Whether the dock button renders correctly.** `addButton()` expects a
  `modifierClass` used to size/position an icon via CSS
  (`.ssb__button-icon.<modifierClass>`); we don't ship a real icon asset, so
  we inject a small `<style>` tag with a gold star glyph instead. This is a
  reasonable guess, not confirmed — if the button shows up blank, the CSS
  selector or specificity is the first thing to check.
- **`UNITCOMMAND_PACK_ARMY`'s exact gather radius.** The game's own tooltip
  says "adjacent," but the precise rule is compiled into the native engine,
  not exposed in any data file.

## Explicitly out of scope (for now)

- Auto-recruiting a commander if the player has none — the button just logs
  and does nothing in that case.
- Reaching across the map to pull in distant units — `PACK_ARMY` only
  gathers what's adjacent to each commander.
