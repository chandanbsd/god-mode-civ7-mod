# Architecture: how Max Command works

This document explains how the mod is built, written for someone who knows
basic JavaScript (functions, `async`/`await`, classes, arrays) but has never
modded a game. If you've built a web app, most of the ideas will feel
familiar. Where they don't, there's an analogy.

**A note on confidence.** Civ VII ships no modding docs or SDK. Everything
here comes from reading the game's own files, reading other people's working
mods, and testing this one in-game. Statements are marked when they are
inference rather than something we tested directly. See
[What we have and haven't verified](#8-what-we-have-and-havent-verified).

---

## 1. The 60-second picture

The mod adds **one button** (a gold star) to the game's sub-system dock (the row
of buttons for the tech tree, civics and so on). Clicking it runs three steps on your units:

1. **Max promotions**: for every *commander* unit you own, buy every
   promotion it can earn.
2. **Upgrade units**: upgrade every unit to the next tier its tech allows
   (Warrior → Swordsman, and so on).
3. **Assemble armies**: tell each commander to gather adjacent units into
   its army.

Independently of the button, the mod also gives every city you own a large
**food boost**, always on. That part is declarative data rather than script
(see [section 4.3](#43-the-data-half-the-food-boost)).

There is no server and no build step. The mod is **one manifest file, one
JavaScript file, two small data files and one text file**. The game loads the
JavaScript into its own UI and the script talks to the game engine through
global objects the engine provides. The data files are read by the game's
mod loader and merged into its rules database.

```mermaid
flowchart LR
    subgraph Mod["Our mod (this repo)"]
        M[god-mode-civ7-mod.modinfo<br/>manifest]
        J[max-command-dock-button.js<br/>the button's logic]
        D[data/*.xml<br/>food boost rules]
        T[ModuleText.xml<br/>display strings]
    end
    subgraph Game["Civilization VII"]
        L[Mod loader]
        UI[UI layer<br/>embedded browser + V8]
        E[Native C++ engine<br/>game state and rules]
    end
    M --> L
    L -->|loads scripts in 'game' scope| UI
    J --> UI
    T --> L
    D --> L
    L -->|merges rules into database| E
    UI <-->|"globals: Players, Units,<br/>Game.UnitCommands, GameInfo"| E
```

---

## 2. Mental model for a web developer

The game's UI is essentially **a web page running inside the game**. The
engine embeds an HTML/CSS/JS renderer (Coherent's *cohtml*) with a V8
JavaScript engine (`Scripting.log` says "Initialized V8-based script
engine"). The base game's own UI is written in TypeScript and shipped
compiled to `.js`. Our mod is plain `.js`, with no compile step.

The game's rules and state (unit positions, XP, gold) do **not** live in
JavaScript. They live in a native engine. JavaScript is a remote control for
it. These analogies hold up well:

| In Civ VII modding | Closest web-dev analogy |
|---|---|
| `.modinfo` | `package.json` + a plugin manifest: declares the mod, its dependencies and which files load when |
| `ActionGroup` with `scope` and `criteria` | Conditional feature loading: "load these files only in this context" |
| `Controls.decorate('panel-sub-system-dock', ...)` | Decorator / middleware / HOC: wraps an existing component to add behavior without editing its source |
| `Game.UnitCommands.sendRequest(...)` | Dispatching a command (Command pattern) or POSTing to a backend: you ask, the engine does it |
| `Game.UnitCommands.canStart(...)` | A dry-run or validation endpoint: "would this command succeed?" |
| `GameInfo.Units`, `GameInfo.UnitPromotions`, ... | Read-only database tables (think EF Core `DbSet`s), queried with `.lookup()` and `.filter()` |
| `Units.get(id)`, `Players.get(id)` | Repository lookups by ID |
| The engine's `fs://game/...` paths | A virtual filesystem, like a bundler's module resolution |

Two consequences shape the whole design:

- **Commands are fire-and-forget.** `sendRequest` returns immediately; the
  engine applies the change a moment later. That's why the code has
  `waitMilliseconds(...)` calls (see [section 6](#6-timing-and-async)).
- **The engine is the authority.** We never decide whether a unit *can* be
  promoted or upgraded. We ask the engine with `canStart`, and it enforces
  the real rules (cost, tech, adjacency, capacity).

---

## 3. Repository layout

```
god-mode-civ7-mod/
├── god-mode-civ7-mod.modinfo        # manifest: what the mod is and what to load
├── data/
│   ├── gameeffects.xml              # the food-boost modifiers (declarative rules)
│   └── traits.xml                   # hooks them onto every major civ's leader trait
├── text/en_us/ModuleText.xml        # LOC_* display strings (mod name, tooltip)
├── ui/max-command/
│   └── max-command-dock-button.js   # the button's logic
├── docs/ARCHITECTURE.md             # you are here
├── README.md                        # install + overview
└── .gitignore
```

The mod folder name, the `id` in the manifest and the `.modinfo` filename
all use the same slug (`god-mode-civ7-mod`). Every mod we looked at does
this; the game appears to key off it.

---

## 4. How the mod loads, step by step

```mermaid
sequenceDiagram
    participant G as Game startup
    participant DB as Mods.sqlite
    participant L as Mod loader
    participant UI as UI layer (V8)
    participant S as our script
    participant D as panel-sub-system-dock

    G->>DB: scan Mods/ folder (our repo is symlinked there)
    L->>DB: parse .modinfo, record actions
    Note over L: ActionGroup scope="game" waits for a game session
    G->>L: player starts or loads a game
    L->>UI: load UIScripts for scope "game"
    UI->>S: run module top-level
    S->>S: inject <style>, log "Script loaded"
    S->>UI: Controls.decorate('panel-sub-system-dock', factory)
    UI->>D: dock panel created
    D->>S: factory(panel) -> new MaxCommandDockDecorator(panel)
    D->>S: afterAttach()
    S->>D: panel.addButton({ callback: runMaxCommand, ... })
    Note over D: gold star appears in the dock
```

### 4.1 Discovery and the manifest

On launch the game scans several folders for `.modinfo` files and records
what it finds in a SQLite database
(`~/Library/Application Support/Civilization VII/Mods.sqlite`). We install
by symlinking this repo into the `Mods/` folder there, so edits take effect
on the next game launch with no copying.

Our manifest, section by section:

```xml
<Mod id="god-mode-civ7-mod" version="1" xmlns="ModInfo">
```
The mod's identity.

```xml
<Properties>
    <Name>LOC_GOD_MODE_CIV7_MOD_NAME</Name>
    <Description>LOC_GOD_MODE_CIV7_MOD_DESCRIPTION</Description>
    <Authors>YOUR_NAME</Authors>
    <Package>Mod</Package>
</Properties>
```
`Name` and `Description` are **localization keys** (`LOC_...`), not literal
text. The game looks them up in `ModuleText.xml`, the same idea as i18n keys
in a web app. (Set `Authors` to your own name.)

```xml
<Dependencies>
    <Mod id="base-standard" title="LOC_MODULE_BASE_STANDARD_NAME" />
</Dependencies>
```
Load after the base game's standard module. Every UI mod we studied
declares this.

```xml
<ActionCriteria>
    <Criteria id="always"><AlwaysMet></AlwaysMet></Criteria>
</ActionCriteria>
```
A named condition. `AlwaysMet` is unconditional. Other mods use criteria
like "only during the Antiquity age" (`<AgeInUse>`) or "only if another mod
is present" (`<ModInUse>`).

```xml
<ActionGroup id="god-mode-civ7-mod-actions" scope="game" criteria="always">
    <Actions>
        <UpdateDatabase>
            <Item>data/gameeffects.xml</Item>
            <Item>data/traits.xml</Item>
        </UpdateDatabase>
        <UIScripts><Item>ui/max-command/max-command-dock-button.js</Item></UIScripts>
        <ImportFiles><Item>ui/max-command/max-command-dock-button.js</Item></ImportFiles>
    </Actions>
</ActionGroup>
```
This is the important part:

- **`scope="game"`** means "apply this while a game is running". The other
  scope is `shell`, which covers menus and the front end. Because our scope
  is `game`, the script does nothing at the main menu. It only loads once you
  start or load a game.
- **`UpdateDatabase`** merges XML rows into the game's rules database when
  the game session is configured. This is how the food boost gets in. See
  [section 4.3](#43-the-data-half-the-food-boost).
- **`UIScripts`** lists JavaScript the UI should run.
- **`ImportFiles`** puts a file into the game's virtual filesystem. We list
  the script in both because every reference mod does. We haven't tested
  removing the `ImportFiles` entry, so it may be redundant for a script.

```xml
<LocalizedText><File>text/en_us/ModuleText.xml</File></LocalizedText>
```
Registers our string table. `ModuleText.xml` defines three keys: the mod
name, its description, and `LOC_MAX_COMMAND_BUTTON` (the button's tooltip).

### 4.2 Why "decorate the dock" and not "make our own panel"

The base game has a row of buttons (`panel-sub-system-dock`) for the tech
tree, civics, and similar screens. It exposes an `addButton({...})` method.
Our script wraps that panel so that, when it's created, we add one more
button. There's no custom window, HTML file or screen to manage.

We reached this design after a first attempt that registered a custom
`Panel` and appended it to `document.body`. See
[Design history](#9-design-history-and-an-honest-caveat) for what we do and
don't actually know about why that was replaced.

### 4.3 The data half: the food boost

Everything so far describes the script. The food boost is a different kind of
mod content: **declarative rules**, not code. If you've used CSS, think
*selector + declaration*. If you've used a policy or rules engine, same idea.
Each rule says *which things* it applies to, *under what conditions*, and
*what to change*, and the engine keeps it applied without any code running.

The rule is split across two files and a chain of three links:

```mermaid
flowchart LR
    T["traits.xml<br/>TraitModifiers row"] -->|hooks onto every<br/>major civ leader| U
    U["MOD_GOD_MODE_UNLIMITED_FOOD_UNLOCK<br/>EFFECT_ATTACH_MODIFIERS<br/>only if player is human"] -->|attaches| F
    F["MOD_GOD_MODE_UNLIMITED_FOOD<br/>EFFECT_CITY_ADJUST_YIELD<br/>YIELD_FOOD +900%"] -->|applies to| C["every city the<br/>player owns"]
```

1. **The hook** (`data/traits.xml`): a `TraitModifiers` row attaches our first
   modifier to `TRAIT_LEADER_MAJOR_CIV`, a trait every major civilization's
   leader has. That's how a mod gets its rules to run at all, a bit like
   registering a middleware.
2. **The gate** (`MOD_GOD_MODE_UNLIMITED_FOOD_UNLOCK`): an
   `EFFECT_ATTACH_MODIFIERS` modifier with a `REQUIREMENT_PLAYER_IS_HUMAN`
   condition. Without the gate, the AI civs would get the boost too. When the
   condition holds, it attaches the real modifier.
3. **The effect** (`MOD_GOD_MODE_UNLIMITED_FOOD`): `collection` says what it
   applies to (`COLLECTION_PLAYER_CITIES`: every city that player owns,
   including ones founded later), `effect` says what to do
   (`EFFECT_CITY_ADJUST_YIELD`), and the arguments say how
   (`YieldType` = `YIELD_FOOD`, `Percent` = `900`).

We copied this chain, including the `900`, from `player-only-cheat-projects`
(a Steam Workshop mod on this machine). **That mod doesn't seem to work in
practice, so it is not evidence that this chain does.** What we can say from
the base game's own data:

| Piece | Base-game evidence |
|---|---|
| `EFFECT_CITY_ADJUST_YIELD` on `COLLECTION_PLAYER_CITIES` | Firaxis's most common pairing for this effect (230 uses) |
| `Percent` argument, `YIELD_FOOD` | 47 uses of `Percent` with this effect; food is a common yield |
| `EFFECT_ATTACH_MODIFIERS` | Over 1,000 uses |
| Trait hook (`TraitModifiers` row) | Used for the same kind of city-yield modifier 25 times |
| `REQUIREMENT_PLAYER_IS_HUMAN` | **Used only twice**, both inverted ("is AI"), one on a unit modifier. Never on a player subject like ours, so this is the least-supported piece |

If the boost does nothing in a new game, suspect the human check first. For a
diagnostic run only, delete the `<SubjectRequirements>` block from
`MOD_GOD_MODE_UNLIMITED_FOOD_UNLOCK` (this boosts the AI civs too) and see
whether food changes.

What to know before trusting it:

- **"Unlimited" is a large multiplier, not infinity.** Yields are numbers, and
  this adds a big percentage to a city's food. Change `Percent` in
  `data/gameeffects.xml` to tune it. We haven't measured the exact in-game
  multiplier. It only changes the food yield; anything else that limits city
  growth is unchanged.
- **It has not been tested in-game yet.** We've checked the XML is well-formed
  and that every ID the files reference is defined, but not that the game
  accepts it or what it does to a city.
- **Existing saves are unproven.** What we know: save files record the IDs of
  the mods that were enabled (the IDs appear as plain text inside the
  `.Civ7Save` files, and the game's load screen tracks `requiredMods`), and on
  a game load the log shows the loader applying each recorded mod's actions.
  Our mod's ID is already in saves made while it was enabled, so loading one
  should pull in our current data files. What we don't know is whether the
  engine attaches a *newly added* trait modifier to a player who already exists
  in a save. Test a new game first, then a copy of a save.
- **Saves made with the boost will require the mod.** The game shows a "Mod
  Missing" message for a save whose required mod isn't installed.
- **No toggle.** It's on whenever the mod is enabled. Disable the mod in the
  Add-Ons screen to turn it off.
- Whether `REQUIREMENT_PLAYER_IS_HUMAN` means "the local player" or "any human
  player" (matters only in multiplayer) is untested.

---

## 5. The script, piece by piece

Everything is in
[`ui/max-command/max-command-dock-button.js`](../ui/max-command/max-command-dock-button.js).
Top to bottom:

### 5.1 Notice what's missing: no `import`, no `require`

`Players`, `Units`, `Game`, `GameInfo`, `GameContext`, `Database`, `Controls`
are never imported. The engine injects them as **globals** before our script
runs. Two consequences:

- A linter or editor will flag them as undefined. That's expected.
- **You can't run this file with Node.** `node --check file.js` only verifies
  *syntax*. All real testing happens inside the game.

### 5.2 Entry point: the bottom of the file

```js
console.log("[Max Command] Script loaded");
Controls.decorate('panel-sub-system-dock', (panel) => new MaxCommandDockDecorator(panel));
```

`Controls.decorate(tagName, factory)` says: *whenever the component
`panel-sub-system-dock` is created, call my factory with it and keep the
object I return.* Our factory returns a `MaxCommandDockDecorator`.

### 5.3 The decorator class

```js
class MaxCommandDockDecorator {
    constructor(panel) { this._panel = panel; }
    beforeAttach() {}
    afterAttach() {
        this._panel.addButton({
            tooltip: "LOC_MAX_COMMAND_BUTTON",
            modifierClass: "max-command",
            callback: runMaxCommand,
            class: "max-command-dock-button",
        });
    }
    beforeDetach() {}
    afterDetach() {}
}
```

The engine calls four lifecycle hooks, much like Angular's `ngOnInit` /
`ngOnDestroy` or React's mount and unmount. We only need `afterAttach` (the
panel is now on screen, so add our button). The other three are empty, but
the engine expects them to exist.

What the options do (read from the base game's `panel-sub-system-dock.js`):

- `tooltip`: a `LOC_` key, resolved through the localization system on hover.
- `callback`: invoked when the player activates the button. The dock listens
  for an `action-activate` event (the game's own click/gamepad-aware event,
  not plain `click`) and then calls this with no arguments.
- `modifierClass`: added as a CSS class to the button and to its icon
  element. This is how we style our own icon (next section).
- `class`: an extra CSS class on the button.

### 5.4 The icon trick

We don't ship an image. The dock paints an icon via CSS on
`.ssb__button-icon.<modifierClass>`, so we inject a `<style>` tag that draws
a Unicode star (`\2605`) in gold using `::after`. In the JS source it's
written `"\\2605"` because the backslash must be escaped *in the JavaScript
string* to reach the CSS as `\2605`.

### 5.5 Orchestration: `runMaxCommand()`

```js
async function runMaxCommand() {
    const player = Players.get(GameContext.localPlayerID);   // the human player
    const commanders = getPlayerUnits(player).filter((u) => u?.isCommanderUnit);

    for (const commander of commanders) totalPromotions += await maxPromotions(commander.id);
    const totalUpgrades = await upgradeAllUnits(player);
    for (const commander of commanders) Game.UnitCommands.sendRequest(commander.id, "UNITCOMMAND_PACK_ARMY", { X: -9999, Y: -9999 });
}
```

The order is deliberate:

1. **Promote first.** Promotions apply to commanders only, and don't depend
   on the other steps.
2. **Upgrade second**, so units are in their final form.
3. **Assemble last**, so freshly upgraded loose units sit next to a commander
   and can be gathered.

It's an `async` function because steps 1 and 2 wait between commands.

### 5.6 Step 1: `maxPromotions(commanderID)`

**Background you need first.** In Civ VII, regular units like Warriors don't
have promotion trees. Only the five *commander* unit types do (Army, Fleet,
Squadron, Carrier, Aerodrome commanders). They level up and make the army
they lead stronger. So "max promotions" means "max every commander".

**The data model.** The promotion tree is stored in the game database as
four linked tables, which is why the code has nested loops:

```
UnitPromotionClassSets        "this commander class may use these disciplines"
  └─ UnitPromotionDisciplines   named sub-trees (e.g. Bastion, Assault, Logistics)
       └─ UnitPromotionDisciplineDetails   the edges: which promotion needs which prerequisite
            └─ UnitPromotions   the promotions themselves
```

`getPromotionChoices(unit)` walks that structure for one commander and
returns a flat list of `{ discipline, promotion }` candidates. It matches the
commander's `PromotionClass` against the class sets and expands each
discipline into its promotions.

**The algorithm.** The tree is a graph with prerequisites, so one pass isn't
enough: buying node A unlocks node B. The loop is:

```
grant a huge amount of XP
repeat (up to 160 times):
    find the first candidate that is
        not already owned
        AND the engine says canEarnPromotion
        AND Game.UnitCommands.canStart(PROMOTE) succeeds
    if none found:
        top up XP (at most 4 times), then retry
        if still none, stop
    otherwise:
        sendRequest(PROMOTE, that promotion)
        wait 75 ms
```

Details worth understanding:

- **`Units.changeExperience(id, 1000000)`** is an engine call that adds XP.
  Buying a promotion costs promotion points earned from XP. We add a huge
  amount so we never run out mid-tree, then re-top-up in case we did.
- **`Database.makeHash("PROMOTION_ARMY_STEADFAST")`.** Commands take
  *numeric hashes* of the type names, not the strings. `makeHash` converts
  them. Think of it as turning a string enum into the integer the backend
  expects.
- **The `160` cap** is a safety valve so a bug can never spin forever. It
  matches the reference implementation we ported from.
- **We re-fetch the unit every iteration** (`Units.get(commanderID)`)
  because state changes after each command, and an old reference may be stale.

### 5.7 Step 2: `upgradeAllUnits(player)`

Upgrading is a different mechanic from promoting: it swaps a unit for its
next-tier type. It's gated by the engine (successor tech researched,
affordable). Two commands exist:

| Command | Sent to | Effect |
|---|---|---|
| `UNITCOMMAND_UPGRADE_ARMY` | a commander | upgrades **everything packed inside** its army |
| `UNITCOMMAND_UPGRADE` | a standalone unit | upgrades that one unit |

So the function runs two *phases*, one per command, each with an `accepts`
filter (commanders vs. non-commanders). Each phase runs in up to 8 *passes*:

```
for each pass:
    for each unit the phase accepts:
        if canStart(command)  ->  sendRequest(command); count it
    if nothing was sent this pass: stop
    wait 300 ms
```

Multiple passes matter because upgrades chain. A Warrior that becomes a
Swordsman may immediately qualify for another upgrade, and the next pass
catches it.

The arguments `{ X: -9999, Y: -9999, UnitAbilityType: -1 }` are
**sentinel values** meaning "no target location, no specific ability". These
commands don't need a map position, but the engine's argument shape still
expects the fields. We copied them from the reference implementation.

**Why we don't enumerate units inside armies.**
`getPlayerUnits()` returns `player.Units.getUnitIds()`. Based on how the
reference mod handles it, that list doesn't include units packed inside a
commander's army (it walks `Armies.get(commander.armyId)` separately). We
don't need to: `UPGRADE_ARMY` sent to the commander already covers them, so
standalone units plus commanders are all we need.

### 5.8 Step 3: assembling armies

```js
Game.UnitCommands.sendRequest(commander.id, "UNITCOMMAND_PACK_ARMY", { X: -9999, Y: -9999 });
```

This is the same command the base game's own **Assemble Army** button sends.
It's a single call with no target plot; the engine gathers eligible
*adjacent* units onto the commander and enforces domain rules (land units
join army commanders, ships join fleet commanders) and capacity. We
re-implement none of that. Capacity is already maximized because step 1
bought the promotions that raise it.

### 5.9 Helpers

- `waitMilliseconds(ms)` wraps `setTimeout` in a Promise so we can
  `await` a delay.
- `getPlayerUnits(player)` maps unit IDs to unit objects, dropping any that
  no longer exist.

---

## 6. Timing and async

Because commands are fire-and-forget, the code can't do:

```js
sendRequest(PROMOTE, x);
const unit = Units.get(id);   // may NOT reflect the promotion yet
```

So we use **fixed delays** (75 ms, 100 ms, 300 ms) between steps, and we
re-check state with `canStart`/`hasPromotion` on the next loop iteration
rather than assuming a command worked.

The reference mods do something more robust: they snapshot state before a
command, then **poll until it changes** (with a timeout), so a slow machine
can't outrun the engine. We chose simplicity. The loop is self-correcting
(it re-asks the engine what's still possible) but it can end early if a delay
is too short. If a click doesn't finish the job, clicking again is safe,
because everything is gated by `canStart`.

---

## 7. Extending the mod

| You want to... | Where to look |
|---|---|
| Add another action to the button | add a function like `upgradeAllUnits`, call it from `runMaxCommand` |
| Add a second dock button | call `addButton` again in `afterAttach` with a new `modifierClass` and matching CSS |
| Open a hotkey instead of / as well as a button | `drongos-cheat-panel` registers an input action in a `database/input.xml` and listens for a `hotkey-...` window event |
| Show a full panel/screen | register a `Panel` with `Controls.define`, mount it with `ContextManager.push(tag, { singleton: true })` (see `drongos-cheat-panel`) |
| Find a command or table name | search the base game: `.../CivilizationVII.app/Contents/Resources/Base/modules/base-standard/{data,ui}` |

Good study material already on this machine (Steam Workshop mods under
`steamapps/workshop/content/1295660/`): `carlos-cheat-menu` (promotions and
upgrades, the source of our two algorithms), `drongos-cheat-panel` (dock
button, hotkeys, full panels), and `boosted-movement` (the smallest possible
data mod).

---

## 8. What we have and haven't verified

**Tested in-game by us:** the mod loads, the dock button appears and works,
and the three steps do their jobs. **The food boost has not been tested
in-game yet.** It was added afterwards and has only been checked for
well-formed XML and consistent IDs.

**Verified by inspecting files** (`Mods.sqlite`, `Modding.log`): the manifest
parses, our `ActionGroup` registers, and our script is listed as a
`UIScripts` and `ImportFiles` action.

**Taken from reference code, not independently tested:**

- `player.Units.getUnitIds()` excluding packed units.
- The food-boost chain: copied from `player-only-cheat-projects`, which
  doesn't seem to work. Most pieces also appear in the base game's data (see
  [section 4.3](#43-the-data-half-the-food-boost)), but the human check on a
  player subject doesn't.
- That commands apply asynchronously. The reference mods poll for the result
  after sending, which is why we wait between commands.
- The meaning of the sentinel args (`-9999`, `-1`).
- That `ImportFiles` is needed alongside `UIScripts`.
- `UNITCOMMAND_PACK_ARMY` gathers only *adjacent* units (the game's own
  tooltip says "adjacent"; the exact radius is native code).

**Known gaps in our implementation:**

- **No re-entrancy guard.** Double-clicking while a run is in progress starts
  a second overlapping run. `carlos-cheat-menu` guards against this with an
  "operation in flight" flag; we don't.
- **No confirmation polling** (see [section 6](#6-timing-and-async)).
- **Errors are invisible.** `runMaxCommand` is `async` and the dock ignores
  its returned promise, so a thrown error becomes an unhandled rejection with
  no on-screen message.
- **Only the local human player** is affected, by design.
- **No auto-recruiting.** With zero commanders, steps 1 and 3 do nothing
  (step 2 still upgrades loose units).

**Logging:** during our testing, our `console.log` lines did **not** appear in
any file under `~/Library/Application Support/Civilization VII/Logs/`,
including `UI.log`, even though the mod demonstrably worked. So don't rely on
`console.log` to prove your script ran. Use the in-game result,
`Mods.sqlite` and `Modding.log` for load status. (Whether `console.error`
behaves differently is untested. The log settings in `AppOptions.txt` and
`UserOptions.txt`, such as `LogSeverity` and `DebugUILoggingLevel`, may
matter.)

Useful checks:

```bash
# Was the mod discovered, and which actions did it register?
sqlite3 -readonly ~/Library/"Application Support"/"Civilization VII"/Mods.sqlite "
  SELECT ag.ActionGroupId, ag.Scope, a.ActionType, ai.Item
  FROM Mods m
  JOIN ActionGroups ag ON ag.ModRowId = m.ModRowId
  JOIN Actions a ON a.ActionGroupRowId = ag.ActionGroupRowId
  JOIN ActionItems ai ON ai.ActionRowId = a.ActionRowId
  WHERE m.ModId = 'god-mode-civ7-mod';"

# Did the loader mention it, and was the group applied for the game session?
grep -n "god-mode-civ7-mod" ~/Library/"Application Support"/"Civilization VII"/Logs/Modding.log

# Syntax-check the script (does NOT run it; engine globals are undefined in Node)
node --check ui/max-command/max-command-dock-button.js
```

---

## 9. Design history and an honest caveat

The first version registered a custom `Panel` (`Controls.define`) with its own
HTML file, and tried to show it by appending the element to `document.body`.
We saw no `console.log` output from it and concluded it hadn't mounted. We
then rebuilt the mod around the dock-decorator pattern from
`drongos-cheat-panel`, which worked.

**That diagnosis was weaker than it looked.** Later we found that *none* of
our `console.log` output reaches the logs even when the mod works (section
7), so "no log output" was never evidence that the first version failed. What
we actually know is that the dock-decorator design works and is a pattern a
real, shipping mod uses. Whether the original `appendChild` approach would
also have worked, or failed for a different reason, is untested. The
simpler design is still the better one: one file, no custom screen to manage.
The lesson for debugging this game is to find a signal you've confirmed
actually appears (a visible UI change, a database row) before reading
silence as failure.
