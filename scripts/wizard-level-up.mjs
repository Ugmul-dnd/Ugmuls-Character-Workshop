import { classSpells, spellProfile } from "./pc-spells.js";
import { pickLevelUpSpells, spendSpellAllowances } from "./level-up-spell-picker.mjs";

export { spendSpellAllowances } from "./level-up-spell-picker.mjs";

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

export async function pickWizardLevelUpSpells(actor, classId, choice) {
  const cls = actor.items.get(classId);
  if (!actor.isOwner || identifier(cls) !== "wizard") throw Error("Choose a Wizard character you own.");
  await pickLevelUpSpells(actor, cls, choice);
}
