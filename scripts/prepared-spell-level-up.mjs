import { pickLevelUpSpells, spendSpellAllowances } from "./level-up-spell-picker.mjs";
import { classSpells, isMageHand, isSwappableClassSpell } from "./pc-spells.js";

const preparedSpells = [0, 2, 4, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22];
const warlockPreparedSpells = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15];
const highestSpell = (id, level) => Math.min(id === "warlock" ? 5 : 9, Math.ceil(level / 2));
const magicalSecretsLists = ["bard", "cleric", "druid", "wizard"];
const thirdCasterPreparedSpells = [0, 0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8, 9, 10, 10, 11, 11, 11, 12, 13];
const thirdCasterSpellLevel = level => Math.ceil(level / 6);

function classIdOf(cls) {
  return cls?.identifier ?? cls?.system?.identifier;
}

function thirdCasterSubclass(actor, cls) {
  const id = classIdOf(cls);
  const expected = { fighter: "eldritchknight", rogue: "arcanetrickster" }[id];
  if (!expected) return null;
  const subclass = cls.subclass ?? actor.itemTypes?.subclass?.find(item => item.system.classIdentifier === id);
  const key = classIdOf(subclass)?.toLowerCase().replace(/[^a-z]/g, "");
  return key === expected && subclass.system.source?.rules !== "2014"
    && subclass.system.spellcasting?.progression === "third" ? subclass : null;
}

function usesPreparedSpellChoices(cls, subclass) {
  return (subclass || ["bard", "sorcerer", "warlock"].includes(classIdOf(cls))) && cls.system.source?.rules !== "2014";
}

function belongsToSpellcasting(advancement, cls, subclass) {
  if (advancement.item.id === cls.id || advancement.item.id === subclass?.id) return true;
  const item = advancement.item;
  return subclass && item.flags?.dnd5e?.advancementRoot?.split(".")[0] === subclass.id
    && /(?:^|-)spellcasting$/.test(classIdOf(item) ?? "");
}

function subclassSpellChoices(actor, cls, subclass, spell) {
  const [itemId, advancementId] = spell.flags?.dnd5e?.advancementOrigin?.split(".") ?? [];
  const advancement = actor.items.get(itemId)?.system.advancement?.get?.(advancementId);
  return advancement?.type === "ItemChoice" && belongsToSpellcasting(advancement, cls, subclass);
}

function preparedCount(id, level) {
  if (id === "bard" && level < 3) return level + 3;
  if (id === "warlock") return warlockPreparedSpells[level];
  return preparedSpells[level];
}

function cantripGain(level, subclass) {
  if (subclass && level === 3) return 2;
  return Number(level === 10 || (!subclass && level === 4));
}

function hasMagicalSecrets(id, level, cantrips) {
  return id === "bard" && level >= 10 && !cantrips;
}

function isPrepared(spell) {
  return spell.system.prepared === CONFIG.DND5E.spellPreparationStates.prepared.value;
}

function swapTargets(actor, cls, choice) {
  return classSpells(actor, cls).filter(spell => choice.previous.has(spell.id)
    && isSwappableClassSpell(spell, cls, choice.cantrips));
}

export function preparedSpellLevelUpChoices(actor, cls, before, steps) {
  const subclass = thirdCasterSubclass(actor, cls);
  if (!usesPreparedSpellChoices(cls, subclass) || !Number.isInteger(before.classLevel) || before.classLevel < 1) return [];
  const id = classIdOf(cls);
  const level = cls.system.levels;
  if (!Number.isInteger(level) || level > 20 || level <= before.classLevel) return [];
  if (subclass && level < 3) return [];
  const arcaneTrickster = Boolean(subclass && id === "rogue");
  const listIds = subclass ? ["wizard"] : undefined;
  const countAt = subclass ? level => thirdCasterPreparedSpells[level] : level => preparedCount(id, level);
  const subclassCasting = subclass ? {
    item: subclass,
    cantrips: (arcaneTrickster ? 3 : 2) + Number(level >= 10),
    prepared: thirdCasterPreparedSpells[level],
    nativeSpells: (actor.itemTypes?.spell ?? []).filter(spell => subclassSpellChoices(actor, cls, subclass, spell)
      || (arcaneTrickster && isMageHand(spell)))
  } : null;
  const choices = [];
  for (const cantrips of [false, true]) {
    const additions = [], secrets = [], swaps = [];
    for (let gained = before.classLevel + 1; gained <= level; gained++) {
      if (subclass && gained < 3) continue;
      const max = cantrips ? 0 : subclass ? thirdCasterSpellLevel(gained) : highestSpell(id, gained);
      const count = cantrips ? cantripGain(gained, subclass) : countAt(gained) - countAt(gained - 1);
      const expanded = hasMagicalSecrets(id, gained, cantrips);
      (expanded ? secrets : additions).push(...Array(count).fill(max));
      if (!subclass || gained > 3) swaps.push({ level: gained, max, listIds: expanded ? magicalSecretsLists : listIds });
    }
    const nativeAdditions = [], nativeSecrets = [];
    for (const { type, flow } of steps) {
      const advancement = flow?.advancement;
      if (type !== "forward" || advancement?.type !== "ItemChoice" || !belongsToSpellcasting(advancement, cls, subclass)) continue;
      const replaced = advancement.value?.replaced?.[flow.level];
      const added = advancement.value?.added?.[flow.level] ?? {};
      for (const spellId of Object.keys(added)) {
        const spell = actor.items.get(spellId);
        if (before.items.has(spellId) || spell?.type !== "spell" || (!isPrepared(spell) && !(subclass && cantrips))
          || (arcaneTrickster && isMageHand(spell))
          || (subclass && spell.system.level > thirdCasterSpellLevel(flow.level))
          || (id === "warlock" && spell.system.level > highestSpell(id, flow.level))
          || (spell.system.level === 0) !== cantrips) continue;
        if (replaced?.replacement === spellId) {
          const index = swaps.findIndex(swap => swap.level === flow.level);
          if (index !== -1) swaps.splice(index, 1);
        } else {
          (hasMagicalSecrets(id, flow.level, cantrips) ? nativeSecrets : nativeAdditions).push(spell.system.level);
        }
      }
    }
    const mageHand = arcaneTrickster && cantrips ? false : null;
    const swap = { label: cantrips ? "Swap Cantrip" : "Swap Spell", cantrips, previous: before.items, swaps, level, subclassCasting, mageHand };
    const add = {
      label: cantrips ? "Add Cantrips" : "Add Prepared Spells", cantrips, level, listIds, subclassCasting, mageHand,
      allowances: spendSpellAllowances(additions, nativeAdditions) ?? []
    };
    if (secrets.length) {
      if (additions.length) choices.push(add);
      choices.push({
        ...add,
        label: additions.length ? "Add Prepared Spells (Magical Secrets)" : add.label,
        allowances: spendSpellAllowances(secrets, nativeSecrets) ?? [],
        listIds: magicalSecretsLists
      });
    } else choices.push(add);
    choices.push(swap);
  }
  if (arcaneTrickster && before.classLevel < 3 && !subclassCasting.nativeSpells.some(isMageHand)) {
    choices.push({ label: "Add Mage Hand", cantrips: true, level, listIds, subclassCasting, mageHand: true, allowances: [0] });
  }
  return choices;
}

export function preparedSpellChoiceCount(actor, cls, choice) {
  return choice.swaps ? Math.min(choice.swaps.length, swapTargets(actor, cls, choice).length) : choice.allowances.length;
}

export async function pickPreparedLevelUpSpells(actor, classId, choice) {
  const cls = actor.items.get(classId);
  if (!actor.isOwner || !usesPreparedSpellChoices(cls, thirdCasterSubclass(actor, cls))) throw Error("The character’s spellcasting is unavailable.");
  const validate = () => {
    const current = actor.items.get(classId);
    if (current?.system.levels !== choice.level || (choice.subclassCasting
      && thirdCasterSubclass(actor, current)?.id !== choice.subclassCasting.item.id)) {
      throw Error("The class or subclass changed. Review spells on the character sheet.");
    }
  };
  validate();
  if (!choice.swaps) return pickLevelUpSpells(actor, cls, choice, { prepare: true, validate });
  if (!preparedSpellChoiceCount(actor, cls, choice)) return;

  const escape = foundry.utils.escapeHTML;
  const targets = swapTargets(actor, cls, choice).sort((a, b) => a.name.localeCompare(b.name));
  const multiple = choice.swaps.length > 1;
  const selection = await foundry.applications.api.DialogV2.wait({
    window: { title: choice.label },
    content: `<p>Choose a spell to replace. The swap is applied after you confirm its replacement.</p>
      ${multiple ? `<label>Class level <select name="swapLevel">${choice.swaps.map(swap =>
        `<option value="${swap.level}">${swap.level}${swap.listIds === magicalSecretsLists ? " (Magical Secrets)" : ""}</option>`).join("")}</select></label>` : ""}
      <label>Replace <select name="outgoing">${targets.map(spell =>
        `<option value="${escape(spell.id)}">${escape(spell.name)}</option>`).join("")}</select></label>`,
    buttons: [
      { action: "continue", label: "Choose Replacement", default: true,
        callback: (_event, _button, dialog) => ({
          id: dialog.element.querySelector('[name="outgoing"]').value,
          level: multiple ? Number(dialog.element.querySelector('[name="swapLevel"]').value) : choice.swaps[0].level
        }) },
      { action: "cancel", label: "Cancel", callback: () => null }
    ],
    rejectClose: false
  });
  if (!selection) return;
  const replace = swapTargets(actor, cls, choice).find(spell => spell.id === selection.id);
  if (!replace) throw Error("The outgoing spell is no longer eligible.");
  const index = choice.swaps.findIndex(swap => swap.level === selection.level);
  if (index === -1) throw Error("That spell swap is no longer available.");
  const swap = choice.swaps[index];
  const imported = await pickLevelUpSpells(actor, cls, {
    label: multiple ? `${choice.label} at ${cls.name} Level ${swap.level}` : choice.label,
    cantrips: choice.cantrips, allowances: [swap.max], listIds: swap.listIds,
    subclassCasting: choice.subclassCasting, mageHand: choice.mageHand
  }, { replace, prepare: true, validate });
  if (imported) choice.swaps.splice(index, 1);
}
