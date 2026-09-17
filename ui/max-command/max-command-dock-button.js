const XP_GRANT_AMOUNT = 1000000;
const MAX_PROMOTION_ITERATIONS = 160;
const MAX_XP_TOPUPS = 4;

function waitMilliseconds(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getPromotionChoices(unit) {
    const unitDefinition = GameInfo.Units.lookup(unit.type);
    const choices = [];
    for (const set of GameInfo.UnitPromotionClassSets) {
        if (set.PromotionClassType !== unitDefinition.PromotionClass) continue;
        const discipline = GameInfo.UnitPromotionDisciplines.lookup(set.UnitPromotionDisciplineType);
        const details = GameInfo.UnitPromotionDisciplineDetails.filter(
            (e) => e.UnitPromotionDisciplineType === set.UnitPromotionDisciplineType
        );
        for (const detail of details) {
            const promotion = GameInfo.UnitPromotions.lookup(detail.UnitPromotionType);
            if (promotion) {
                choices.push({ discipline, promotion });
            }
        }
    }
    return choices;
}

// Ported from carlos-cheat-menu's applyCommanderPoints: pump XP, then repeatedly
// buy the next purchasable promotion node until none remain, topping up XP a
// few more times if the tree is deeper than one XP grant covers.
async function maxPromotions(commanderID) {
    let granted = 0;
    let topUps = 0;
    Units.changeExperience(commanderID, XP_GRANT_AMOUNT);
    await waitMilliseconds(100);

    for (let i = 0; i < MAX_PROMOTION_ITERATIONS; i++) {
        const unit = Units.get(commanderID);
        if (!unit?.Experience) break;

        let chosenArgs = null;
        for (const { discipline, promotion } of getPromotionChoices(unit)) {
            const alreadyEarned = unit.Experience.hasPromotion(
                discipline.UnitPromotionDisciplineType,
                promotion.UnitPromotionType
            );
            if (alreadyEarned) continue;
            if (!unit.Experience.canEarnPromotion(discipline.UnitPromotionDisciplineType, promotion.UnitPromotionType, false)) {
                continue;
            }

            const args = {
                PromotionType: Database.makeHash(promotion.UnitPromotionType),
                PromotionDisciplineType: Database.makeHash(discipline.UnitPromotionDisciplineType),
            };
            if (Game.UnitCommands.canStart(commanderID, UnitCommandTypes.PROMOTE, args, false)?.Success) {
                chosenArgs = args;
                break;
            }
        }

        if (!chosenArgs) {
            if (topUps >= MAX_XP_TOPUPS) break;
            topUps++;
            Units.changeExperience(commanderID, XP_GRANT_AMOUNT);
            await waitMilliseconds(100);
            continue;
        }

        Game.UnitCommands.sendRequest(commanderID, UnitCommandTypes.PROMOTE, chosenArgs);
        await waitMilliseconds(75);
        granted++;
    }
    return granted;
}

async function runMaxCommand() {
    console.log("[Max Command] Button activated");
    const player = Players.get(GameContext.localPlayerID);
    if (!player) {
        console.error("[Max Command] No local player found");
        return;
    }

    const commanders = player.Units.getUnitIds()
        .map((id) => Units.get(id))
        .filter((unit) => unit?.isCommanderUnit);

    if (commanders.length === 0) {
        console.log("[Max Command] No commanders found - nothing to do");
        return;
    }

    let totalGranted = 0;
    for (const commander of commanders) {
        totalGranted += await maxPromotions(commander.id);
        // Mirrors the base game's own "Assemble Army" button: fire-and-forget,
        // the native engine gathers eligible adjacent units on its own.
        Game.UnitCommands.sendRequest(commander.id, "UNITCOMMAND_PACK_ARMY", { X: -9999, Y: -9999 });
    }

    console.log(`[Max Command] Done - ${commanders.length} commander(s), ${totalGranted} promotion(s) granted`);
}

// Panels register via Controls.define/ContextManager.push for full "screens";
// for a single always-present button, decorating the existing dock (the same
// technique drongos-cheat-panel uses for its own dock button) is simpler and
// doesn't need a custom panel/HTML file at all.
class MaxCommandDockDecorator {
    constructor(panel) {
        this._panel = panel;
    }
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

// We don't ship an icon asset, so give the button's icon slot a visible glyph
// via CSS instead (createButton() applies `.ssb__button-icon.<modifierClass>`).
const style = document.createElement("style");
style.textContent = `
.ssb__button-icon.max-command::after {
    content: "\\2605";
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    font-size: 20px;
    color: #ffd700;
}
`;
document.head.appendChild(style);

console.log("[Max Command] Script loaded");
Controls.decorate('panel-sub-system-dock', (panel) => new MaxCommandDockDecorator(panel));
