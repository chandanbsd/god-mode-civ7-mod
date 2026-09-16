import Panel from '/core/ui/panel-support.js';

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

class MaxCommandPanel extends Panel {
    onInitialize() {
        console.log("[Max Command] Panel loaded");
    }
    onAttach() {
        super.onAttach();
        const button = this.Root.querySelector(".max-command-button");
        button?.addEventListener("click", () => {
            runMaxCommand();
        });
    }
}

Controls.define('panel-max-command', {
    createInstance: MaxCommandPanel,
    description: 'Max Command button panel',
    classNames: ['max-command-panel', 'top-16', 'left-16', 'absolute'],
    content: ['fs://game/god-mode-civ7-mod/ui/max-command/max-command-panel.html'],
    attributes: [],
});

// Self-mount: no dock/hotkey integration exists yet, so we just attach
// directly to the document once this module loads. Unverified timing/path -
// see README "Known unknowns".
const maxCommandPanelElement = document.createElement('panel-max-command');
document.body.appendChild(maxCommandPanelElement);
