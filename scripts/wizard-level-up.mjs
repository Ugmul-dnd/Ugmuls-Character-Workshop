import { classSpells, importClassSpells, spellCandidates, spellPickerOptions, spellProfile } from "./pc-spells.js";
import { requestSheetSpellSelection } from "./sheet-compendium-browser.js";

const SAVANT_SCHOOLS = {
  "abjuration-savant": "abj", "conjuration-savant": "con", "divination-savant": "div",
  "enchantment-savant": "enc", "evocation-savant": "evo", "illusion-savant": "ill",
  "necromancy-savant": "nec", "transmutation-savant": "trs"
};
const identifier = item => item?.identifier ?? item?.system?.identifier;
const origin = item => item?.flags?.dnd5e?.advancementOrigin?.split(".")[0];
const normalized = name => name?.toLowerCase().replace(/[^a-z0-9]+/g, "");
const highestWizardSpell = level => Math.min(9, Math.ceil(level / 2));

export function wizardCantripLimit(actor, cls) {
  if (identifier(cls) !== "wizard") return null;
  const configured = spellProfile(actor, cls)?.cantrips;
  if (configured > 0) return configured;
  const level = cls.system.levels;
  return level >= 10 ? 5 : level >= 4 ? 4 : 3;
}

function schoolSavant(actor, cls) {
  const subclass = cls.subclass ?? actor.itemTypes?.subclass?.find(item => item.system.classIdentifier === "wizard");
  if (!subclass || subclass.system.source?.rules === "2014") return null;
  const matches = (actor.itemTypes?.feat ?? []).flatMap(feature => {
    if (origin(feature) !== subclass.id && feature.advancementRootItem?.id !== subclass.id) return [];
    const school = SAVANT_SCHOOLS[identifier(feature)] ?? Object.entries(SAVANT_SCHOOLS)
      .find(([key]) => normalized(key) === normalized(feature.name))?.[1];
    if (!school || feature.system.source?.rules === "2014") return [];
    const description = feature.system.description?.value?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ") ?? "";
    const official = [feature, subclass].some(item => /^Compendium\.(dnd-players-handbook|dnd-arcana-unleashed|dnd5e\.classes24)\./
      .test(item._stats?.compendiumSource ?? item.flags?.core?.sourceId ?? ""));
    return official || /new level of spell slots/i.test(description) ? [{ feature, school, subclass }] : [];
  });
  return matches.length === 1 ? matches[0] : null;
}

// Use the earliest eligible allowance for each spell so later tiers remain available.
export function spendSpellAllowances(allowances, spellLevels) {
  const remaining = [...allowances];
  for (const level of [...spellLevels].sort((a, b) => a - b)) {
    const index = remaining.findIndex(max => level <= max);
    if (index < 0) return null;
    remaining.splice(index, 1);
  }
  return remaining;
}

export function wizardLevelUpChoices(actor, cls, before, steps) {
  if (identifier(cls) !== "wizard" || !Number.isInteger(before.classLevel)) return [];
  const savant = schoolSavant(actor, cls);
  const newSavant = savant && !before.items.has(savant.feature.id);
  const savantLevel = newSavant
    ? steps.find(step => step.type === "forward" && step.flow?.advancement.item.id === savant.subclass.id
      && step.flow.advancement.id === savant.feature.flags?.dnd5e?.advancementOrigin?.split(".")[1])?.flow.level ?? 3
    : 3;
  const book = [], school = [];
  for (let level = before.classLevel + 1; level <= cls.system.levels; level++) {
    const max = highestWizardSpell(level);
    if (level > 1) book.push(max, max);
    if (!savant) continue;
    if (newSavant && level === savantLevel) school.push(2, 2);
    if (level > savantLevel && max > highestWizardSpell(level - 1)) school.push(max);
  }

  const owned = actor.itemTypes?.spell ?? [];
  const newSpells = owned.filter(spell => !before.items.has(spell.id));
  const always = globalThis.CONFIG?.DND5E?.spellPreparationStates?.always?.value;
  const addToBook = spell => spell.system.level > 0 && (always == null || spell.system.prepared !== always);
  const nativeChoices = new Set(steps.filter(step => step.type === "forward"
    && step.flow?.advancement.type === "ItemChoice" && step.flow.advancement.item.id === cls.id)
    .map(step => `${cls.id}.${step.flow.advancement.id}`));
  const nativeBook = newSpells.filter(spell => addToBook(spell) && nativeChoices.has(spell.flags?.dnd5e?.advancementOrigin));
  const savantChoices = new Set(steps.flatMap(({ type, flow }) => {
    const advancement = flow?.advancement;
    if (!savant || type !== "forward" || advancement?.item.id !== savant.subclass.id
      || advancement.type !== "ItemChoice" || !/savant/i.test(advancement.title ?? "")) return [];
    return [`${savant.subclass.id}.${advancement.id}`];
  }));
  const nativeSchool = savant ? newSpells.filter(spell => addToBook(spell) && spell.system.school === savant.school
    && (origin(spell) === savant.feature.id
      || savantChoices.has(spell.flags?.dnd5e?.advancementOrigin))) : [];
  const cantripLimit = wizardCantripLimit(actor, cls);
  const wizardCantrips = classSpells(actor, cls).filter(spell => spell.system.level === 0);
  const gainedNatively = wizardCantrips.filter(spell => !before.items.has(spell.id)).length;
  const newCantrips = Math.max(0, Math.min(cantripLimit - wizardCantrips.length,
    cantripLimit - (before.wizardCantrips ?? cantripLimit) - gainedNatively));
  const remainingBook = spendSpellAllowances(book, nativeBook.map(spell => spell.system.level)) ?? [];
  const remainingSchool = spendSpellAllowances(school, nativeSchool.map(spell => spell.system.level)) ?? [];

  return [
    { label: "Add Wizard Spells", allowances: remainingBook },
    ...(savant && remainingSchool.length ? [{ label: "Add Subclass Spells", school: savant.school, allowances: remainingSchool }] : []),
    { label: "Add Cantrips", cantrips: true, allowances: Array(newCantrips).fill(0) }
  ];
}

function sameSpell(left, right) {
  return (identifier(left) && identifier(left) === identifier(right))
    || (normalized(left.name) && normalized(left.name) === normalized(right.name));
}

function knownSpell(actor, spell) {
  return (actor.itemTypes?.spell ?? []).some(owned => sameSpell(spell, owned));
}

export async function pickWizardLevelUpSpells(actor, classId, choice) {
  const cls = actor.items.get(classId);
  if (!actor.isOwner || identifier(cls) !== "wizard") throw Error("Choose a Wizard character you own.");
  const { allowances, cantrips = false, school = null } = choice;
  if (!allowances.length) return;
  const profile = spellProfile(actor, cls);
  if (!profile) throw Error("The Wizard’s spellcasting is unavailable.");
  const maxLevel = cantrips ? 0 : Math.min(allowances.at(-1), profile.maxLevel);
  if (!cantrips && maxLevel < 1) throw Error("No spell slots are configured for this Wizard.");
  const candidates = await spellCandidates(actor, cantrips, { cls, maxLevel, school });
  const allowed = new Map(candidates.map(item => [item.uuid, item]));
  if (!candidates.some(item => !knownSpell(actor, item))) throw Error("No eligible new spells are available in the enabled compendiums.");

  const options = spellPickerOptions({ ...profile, maxLevel }, new Set(allowed.keys()), allowances.length, cantrips);
  if (!cantrips) {
    options.filters.locked.additional.level = { max: maxLevel };
    options.filters.locked.arbitrary = [{ k: "system.level", o: "gte", v: 1 }];
    options.filters.initial.additional = { level: { min: 1 } };
  }
  if (school) options.filters.locked.additional.school = { [school]: 1 };
  options.selection.min = 1;
  options.window = { title: choice.label };
  const tiers = [...new Set(allowances)].map(max => `${allowances.filter(value => value === max).length} up to level ${max}`);
  options.hint = cantrips ? `Choose up to ${allowances.length} Wizard cantrips.`
    : `Choose up to ${allowances.length} spells. Allowances: ${tiers.join(", ")}.`;
  options.prerequisites.validate = entry => {
    const candidate = allowed.get(entry.uuid);
    const known = knownSpell(actor, candidate ?? entry);
    return new Map([["wizardLevelUp", {
      valid: Boolean(candidate) && !known,
      label: known ? "Already on this character" : "Available Wizard spell for this choice",
      quiet: true
    }]]);
  };

  class WizardSpellSelector extends dnd5e.applications.CompendiumBrowser {
    _onChangeForm(formConfig, event) {
      const input = event.target;
      if (!cantrips && input.name === "additional.level.min") {
        input.value = String(Math.max(1, Math.min(maxLevel, Math.trunc(Number(input.value)) || 1)));
      }
      if (input.name === "selected" && input.checked) {
        const proposed = new Set([...this.selected, input.value]);
        const levels = Array.from(proposed, uuid => allowed.get(uuid)?.system.level ?? Infinity);
        if (!spendSpellAllowances(allowances, levels)) {
          input.checked = false;
          ui.notifications.warn("That spell would exceed the spell allowances for this level-up.");
          return;
        }
      }
      return super._onChangeForm(formConfig, event);
    }
  }
  const selected = await requestSheetSpellSelection(actor, WizardSpellSelector, options);
  if (!selected?.size) return;
  let remaining;
  await importClassSpells(actor, selected, {
    cls, cantrips, maxLevel, school,
    validateSelection(spells) {
      if (spells.some(spell => knownSpell(actor, spell))) throw Error("A selected spell is already on this character.");
      if (spells.some((spell, index) => spells.slice(0, index).some(other => sameSpell(spell, other)))) {
        throw Error("The selection contains more than one copy of a spell.");
      }
      if (spells.some(spell => school && spell.system.school !== school)) throw Error("A selected spell is outside the subclass school.");
      if (spells.some(spell => cantrips ? spell.system.level !== 0 : spell.system.level < 1)) {
        throw Error("A selected spell has the wrong level.");
      }
      remaining = spendSpellAllowances(allowances, spells.map(spell => spell.system.level));
      if (!remaining) throw Error("The selected spell levels exceed the allowances shown for this level-up.");
    }
  });
  choice.allowances = remaining;
}
