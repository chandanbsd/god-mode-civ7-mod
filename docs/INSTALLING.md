# Installing, testing and packaging Max Command

How to get the mod into Civilization VII, iterate on it, build a zip other
people can use, and fix the usual problems.

**What's verified.** Everything here was checked on one machine: macOS, the
Steam install of Civ VII. The symlink install is what we actually use and
test. Other platforms and distribution methods are marked as untested. See
[What we have and haven't verified](#9-what-we-have-and-havent-verified).

---

## 1. How the game finds mods

At launch the game scans a list of folders for `.modinfo` files and records
what it finds in a SQLite database (`Mods.sqlite`). It prints the full list of
folders it scanned to `Modding.log`, which is the most reliable way to find the
right place on **any** OS:

```bash
grep -n -A12 "Discovering new mods" ~/Library/"Application Support"/"Civilization VII"/Logs/Modding.log
```

On this machine that list contained:

| Location | What lives there |
|---|---|
| `.../CivilizationVII.app/Contents/Resources/Base` and `.../DLC` | The base game and Firaxis DLC (also structured as mods) |
| `.../steamapps/workshop/content/1295660/<id>/` | Steam Workshop subscriptions (1295660 is Civ VII's Steam app ID) |
| `~/Library/Application Support/Civilization VII/Mods/` | **Mods you install by hand. This is where ours goes.** |

The manual `Mods/` folder is the one to use. The game's UI distinguishes
"community content" from "Steam Workshop content" (Workshop mods get an icon
in the Add-Ons list). We assume hand-installed mods count as community
content but didn't check how ours is labeled.

> **Windows/Linux:** we haven't tested either. Don't trust a path from
> memory. Launch the game once and read the scan list from `Modding.log` as
> above.

---

## 2. Install for development (symlink)

A symlink means the game reads straight from this repo, so there's nothing to
re-copy after an edit.

From the repo root:

```bash
ln -s "$PWD" ~/Library/"Application Support"/"Civilization VII"/Mods/god-mode-civ7-mod
```

Check it:

```bash
ls -l ~/Library/"Application Support"/"Civilization VII"/Mods/
```

You should see `god-mode-civ7-mod -> /path/to/this/repo`.

**What the game sees.** The folder must have the `.modinfo` file at its top
level: `Mods/god-mode-civ7-mod/god-mode-civ7-mod.modinfo`. Extra files such as
`README.md`, `docs/` and `.git` are harmless. A Workshop mod on this machine
(`drongos-cheat-panel`) ships with its whole `.git` folder and loads fine.

**Keep the drive mounted.** If the repo lives on an external drive (ours is on
`/Volumes/T7`), the symlink dangles when the drive is unplugged and the mod
silently disappears.

### 2.1 Launch and verify

1. Start Civ VII.
2. Confirm the game discovered the mod (no need to start a game for this):

   ```bash
   sqlite3 -readonly ~/Library/"Application Support"/"Civilization VII"/Mods.sqlite \
     "SELECT ModId, Version, quote(Disabled) FROM Mods WHERE ModId='god-mode-civ7-mod';"
   ```

   Expect `god-mode-civ7-mod|1|NULL`. `NULL` means nobody has explicitly
   toggled it, and in our testing the mod ran in that state. The schema file's
   comments describe `1` as explicitly enabled and `-1` as explicitly
   disabled.

3. Confirm its actions registered:

   ```bash
   sqlite3 -readonly -header -column ~/Library/"Application Support"/"Civilization VII"/Mods.sqlite "
     SELECT ag.ActionGroupId, ag.Scope, a.ActionType, ai.Item
     FROM Mods m
     JOIN ActionGroups ag ON ag.ModRowId = m.ModRowId
     JOIN Actions a ON a.ActionGroupRowId = ag.ActionGroupRowId
     JOIN ActionItems ai ON ai.ActionRowId = a.ActionRowId
     WHERE m.ModId = 'god-mode-civ7-mod';"
   ```

   Expect one `game`-scope group with `UpdateDatabase` rows for
   `data/gameeffects.xml` and `data/traits.xml`, plus `UIScripts` and
   `ImportFiles` rows for `ui/max-command/max-command-dock-button.js`.

4. Check the mod is enabled in the game's **Add-Ons** screen. The game's own
   text calls it "add-ons" (for example "Mods can be enabled in the add-ons
   menu"). The screen has a per-mod toggle plus **Enable All** and
   **Disable User** buttons. You may not need to touch it, since our mod loaded
   without an explicit toggle, but it's the first place to look if the button
   doesn't appear.

5. **Start or load a game.** The mod's action group is `scope="game"`, so
   nothing happens at the main menu. In a game, look in the sub-system dock
   (the row with the tech tree and civics buttons) for a gold star with the
   tooltip "Max Command".

---

## 3. Day-to-day development loop

```bash
# 1. Edit files.
# 2. Check syntax. Neither check runs the mod; they only catch typos.
node --check ui/max-command/max-command-dock-button.js
xmllint --noout god-mode-civ7-mod.modinfo text/en_us/ModuleText.xml
# 3. Relaunch Civ VII, start or load a game, click the star.
```

Notes:

- `xmllint` prints `namespace warning : xmlns: URI ModInfo is not absolute` for
  the `.modinfo`. That's expected: the game's own `.modinfo` files use the same
  non-absolute namespace. Only real errors matter.
- We always **relaunched the game** after edits. We haven't tested whether the
  game picks up script changes without a restart.
- **`console.log` output is not a reliable signal.** In our testing none of it
  reached any log file, even though the mod worked. Verify with the database
  queries above and by what happens in-game. See
  [ARCHITECTURE.md](ARCHITECTURE.md#8-what-we-have-and-havent-verified).
- You can't run the `.js` outside the game, so there are no unit tests. The
  engine's globals (`Players`, `Units`, `Game`, ...) don't exist in Node.

---

## 4. Install from a zip (for other people)

Give them the zip from [section 5](#5-building-a-zip) and these steps:

1. Quit the game.
2. Unzip so that the **folder containing the `.modinfo`** sits directly inside
   the `Mods/` folder:

   ```
   Mods/
   └── god-mode-civ7-mod/
       ├── god-mode-civ7-mod.modinfo
       ├── text/en_us/ModuleText.xml
       └── ui/max-command/max-command-dock-button.js
   ```

   A zip that extracts one level too deep
   (`Mods/god-mode-civ7-mod/god-mode-civ7-mod/...`) or too shallow (files
   loose in `Mods/`) is the most likely way this goes wrong. We've only
   confirmed that the one-level layout above is found by the game.
3. Launch the game, check the **Add-Ons** screen, start a game.

> We have **not** tested a real copy-install end to end, because our own setup
> uses a symlink. The layout is identical to what the loader sees through the
> symlink, so we expect it to work, but treat the first install from a zip as
> a test.

Don't have both a copied folder and a symlink with the same mod ID installed
at once. Remove one first.

---

## 5. Building a zip

`git archive` builds a zip straight from committed files, so it can never pick
up `.git`, stray files or half-finished edits.

```bash
# Commit first. git archive only includes what's committed at HEAD.
mkdir -p dist

# Full: everything tracked in the repo (includes README, docs, .gitignore)
git archive --format=zip --prefix=god-mode-civ7-mod/ \
  -o dist/god-mode-civ7-mod.zip HEAD

# Lean: just what the game needs
git archive --format=zip --prefix=god-mode-civ7-mod/ \
  -o dist/god-mode-civ7-mod-lean.zip HEAD -- . \
  ':(exclude)docs' ':(exclude)README.md' ':(exclude).gitignore'
```

`--prefix=god-mode-civ7-mod/` makes the zip contain a single top-level folder,
which gives the one-level layout from [section 4](#4-install-from-a-zip-for-other-people).
Add `dist/` to `.gitignore` if you build zips regularly.

Both commands were run and the contents inspected (before the `data/` files
were added). The lean zip should contain exactly what the game needs:

```
god-mode-civ7-mod/god-mode-civ7-mod.modinfo
god-mode-civ7-mod/data/gameeffects.xml
god-mode-civ7-mod/data/traits.xml
god-mode-civ7-mod/text/en_us/ModuleText.xml
god-mode-civ7-mod/ui/max-command/max-command-dock-button.js
```

### 5.1 Pre-flight check

Before sharing, unzip into a scratch folder, `cd` into the mod folder, and run
this to make sure every file the manifest names actually exists:

```bash
python3 - <<'EOF'
import re, os
s = open("god-mode-civ7-mod.modinfo").read()
items = re.findall(r"<Item[^>]*>([^<]+)</Item>", s) + re.findall(r"<File>([^<]+)</File>", s)
missing = [i for i in items if not os.path.exists(i)]
print("missing:", missing or "none")
EOF
xmllint --noout god-mode-civ7-mod.modinfo text/en_us/ModuleText.xml
```

This catches the classic packaging mistake of renaming or moving a file
without updating `<UIScripts>`, `<ImportFiles>` or `<LocalizedText>`.

### 5.2 Checklist before you share it

- [ ] Replace `<Authors>YOUR_NAME</Authors>` in the `.modinfo`.
- [ ] Bump `version="1"` on the `<Mod>` element when you ship a change.
- [ ] Make sure the description in `ModuleText.xml` still matches what the
      button does.
- [ ] Decide whether the GitHub repo should be public (it is currently
      private) and pick a license.
- [ ] Other mods declare extra `<Properties>` such as `<Version>`,
      `<LastUpdated>` and `<AffectsSavedGames>` (`drongos-cheat-panel` sets it
      to `0`). We don't, and we haven't tested what the defaults mean for
      saves, so read a few reference mods before relying on them.

---

## 6. Updating and uninstalling

**Update (symlink install):** edit the repo, relaunch the game.

**Update (copied install):** replace the folder with the new one while the
game is closed.

**Disable without uninstalling:** use the toggle in the **Add-Ons** screen.

**Uninstall a symlink:**

```bash
rm ~/Library/"Application Support"/"Civilization VII"/Mods/god-mode-civ7-mod
```

> Use plain `rm` with **no trailing slash** and **no `-r`**. On a symlink that
> removes only the link, and your repo is untouched. `rm -rf .../god-mode-civ7-mod/`
> (with the trailing slash) can follow the link and delete the repo's contents.

**Uninstall a copied folder:** delete `Mods/god-mode-civ7-mod/` while the game
is closed.

---

## 7. Troubleshooting

| Symptom | Check |
|---|---|
| Not in `Mods.sqlite` at all | `ls -l` the `Mods/` folder: is the symlink there and does its target exist? Is the external drive mounted? Is the `.modinfo` at the **top level** of that folder? Does `xmllint --noout` pass? Does the `Modding.log` scan list include your `Mods/` path? |
| In `Mods.sqlite`, but no star button | Are you **inside a game**? (`scope="game"`: it won't appear in menus.) Is the mod enabled in **Add-Ons**? Is `Disabled` `-1` in the database? Is the dock visible on the current screen? |
| Mod worked yesterday, gone today | A game update can reset mod settings. The game shows a notice saying so and tells you to re-enable mods in the add-ons menu. |
| Edited a file but nothing changed | Relaunch the game. If you copy-installed instead of symlinking, you're running the old copy. |
| Food boost doesn't seem to do anything | It's untested. Start a **new** game first (we don't know how it behaves on existing saves). Check `Database.log` for errors from `data/gameeffects.xml` or `data/traits.xml`, and confirm the `UpdateDatabase` rows show up in the `Mods.sqlite` query. It only affects the human player. The human check is the least-proven piece; see [ARCHITECTURE.md](ARCHITECTURE.md#43-the-data-half-the-food-boost) for how to test without it. |
| Button appears but nothing happens | Not always a bug. Each step is gated by the engine. With no commanders, promotions and army assembly do nothing; upgrades need the successor unit researched and enough gold; assembly only gathers *adjacent* units. |
| Can't tell whether the script ran | Don't rely on `console.log`. See [section 3](#3-day-to-day-development-loop). Use the in-game result and the database queries instead. |
| Zip installs but nothing loads | Check nesting. `.modinfo` must be exactly one folder below `Mods/`. |

---

## 8. Publishing to the Steam Workshop

We haven't done this and can't give verified steps. What we do know:

- The game's scripts we searched show **no publishing UI**. The only Workshop
  code in the game's UI scripts displays Workshop-subscribed mods with an icon.
- A Workshop mod, as downloaded to this machine, is a plain folder with the
  `.modinfo` at its root plus `data/`, `ui/`, `text/` and so on. That's the
  same shape as this repo's lean zip.
  One of the four we looked at (`drongos-cheat-panel`) includes a
  `thumbnail.png`; the other three don't.
- Publishing is a **public action under your Steam account**, so it should be
  something you do deliberately. Look up Steam's current Workshop upload
  process for Civ VII before attempting it.

---

## 9. What we have and haven't verified

**Tested on this machine (macOS, Steam install):**

- Symlink install into `~/Library/Application Support/Civilization VII/Mods/`
  is discovered, registers its actions, and runs in a game.
- `Mods.sqlite` queries and `Modding.log` scan-path output as shown above.
- The `git archive` commands and the pre-flight check, run against a scratch
  folder.
- The in-game screen is named **Add-Ons**. This comes from the game's own text
  and UI scripts. We haven't documented the exact menu path to reach it.

**Not tested:**

- The food boost (`data/`). It's new; the XML is well-formed and its IDs are
  consistent, but nobody has seen it work in a game.
- Copy-install or zip-install into `Mods/`.
- Windows or Linux paths and behavior.
- Hot reload (changes without a restart).
- Steam Workshop publishing.
- What `AffectsSavedGames` and other optional properties do.
- How the game handles loading a save made with a different mod set. The
  save/load screen does display each save's mod list, so mismatches are
  something the game is aware of.
