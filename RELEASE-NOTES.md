# v0.3.0 — Beta

Character Workshop now helps you finish a character’s level-up in Foundry. The summary shows changes to hit points, slots, proficiencies, and granted items, and offers spell choices for supported classes.

## Level-up spell choices

- **Wizard** can add spellbook spells, cantrips, and eligible school Savant spells.
- **Bard, Sorcerer, and Warlock** can add newly earned prepared spells and swap one prepared spell and one cantrip on level-up. Bard accounts for Magical Secrets, and Warlock uses Pact Magic slot limits.
- **Eldritch Knight and Arcane Trickster** can add and swap spells from the Wizard list using their subclass progression. Arcane Trickster’s Mage Hand stays outside the swap list.
- **Cleric, Druid, and Paladin** automatically receive available compendium spells, unprepared, when their class unlocks a new spell tier.

## Guided Setup and character sheet tools

- Fast Forward is checked by default in Guided Setup. It applies grants that require no player choice.
- Workshop Settings on the character sheet gives players control over Fast Forward and average HP during level-up.
- Skills & Tools review traces proficiencies back to their sources, highlights gaps and overlaps, and opens the relevant native advancement for supported edits.
- Starting-equipment previews and tool selections retain their compendium source identity.

## Requirements

Foundry VTT v14 and D&D5e 6.0.6 or later. Install or update using the `module.json` manifest. Spell choices use the installed compendiums available to your world. The D&D Beyond importer remains a beta one-time import.
