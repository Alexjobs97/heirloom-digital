import { findCanonicalId } from "./ingredients";

/**
 * Ingredient matching shared by inventory, recipe availability and stock deduction.
 * Canonical IDs from the ingredient dictionary take precedence over free-text matching.
 */

const MANUAL_ALIASES: Record<string, string> = {
  "pepe": "black_pepper",
  "pepe nero": "black_pepper",
  "pepe macinato": "black_pepper",
  "black pepper": "black_pepper",
  "noodle": "noodles",
  "noodles": "noodles",
  "noodle di riso": "noodles",
  "noodles di riso": "noodles",
  "rice noodle": "noodles",
  "rice noodles": "noodles",
  "rice vermicelli": "noodles",
  "vermicelli di riso": "noodles",
  "spaghetti di riso": "noodles",
  "rice stick noodles": "noodles",
  "acqua": "water",
  "water": "water",
  "farina": "flour",
  "flour": "flour",
  "zucchero": "sugar",
  "sugar": "sugar",
  "sale": "salt",
  "salt": "salt",
};

const IRREGULAR: Record<string, string> = {
  arance: "arancia",
  pomodori: "pomodoro",
  patate: "patata",
  zucchine: "zucchina",
  carote: "carota",
  cipolle: "cipolla",
  mele: "mela",
  pere: "pera",
  uova: "uovo",
  funghi: "fungo",
  limoni: "limone",
  peperoni: "peperone",
  melanzane: "melanzana",
  fragole: "fragola",
  noodles: "noodle",
  oranges: "orange",
  tomatoes: "tomato",
  potatoes: "potato",
  onions: "onion",
  mushrooms: "mushroom",
  carrots: "carrot",
  lemons: "lemon",
  eggs: "egg",
  strawberries: "strawberry",
};

export function normalizeFoodName(value: string): string {
  return value
    .toLocaleLowerCase("it-IT")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function singularizeToken(token: string): string {
  if (IRREGULAR[token]) return IRREGULAR[token];
  if (token.length > 4 && token.endsWith("ies")) return token.slice(0, -3) + "y";
  if (token.length > 5 && /(ches|shes|xes|zes)$/.test(token)) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);

  // Italian regular plurals. These rules are deliberately conservative.
  if (token.length > 4 && token.endsWith("i")) return token.slice(0, -1) + "o";
  if (token.length > 4 && token.endsWith("e")) return token.slice(0, -1) + "a";
  return token;
}

export function normalizeFoodPhrase(value: string): string {
  return normalizeFoodName(value)
    .split(" ")
    .map(singularizeToken)
    .join(" ");
}

export function canonicalFoodId(value: string, existingId?: string): string {
  const clean = normalizeFoodName(value);
  if (!clean) return existingId ?? "";
  if (MANUAL_ALIASES[clean]) return MANUAL_ALIASES[clean];

  const dictionaryId = findCanonicalId(clean, "it") ?? findCanonicalId(clean, "en");
  if (dictionaryId) return dictionaryId;

  const singular = normalizeFoodPhrase(clean);
  if (MANUAL_ALIASES[singular]) return MANUAL_ALIASES[singular];
  const singularId = findCanonicalId(singular, "it") ?? findCanonicalId(singular, "en");
  return singularId ?? existingId ?? singular.replace(/\s+/g, "_");
}

export function sameFood(
  nameA: string,
  idA: string | undefined,
  nameB: string,
  idB: string | undefined
): boolean {
  const canonicalA = canonicalFoodId(nameA, idA);
  const canonicalB = canonicalFoodId(nameB, idB);
  if (canonicalA && canonicalB && canonicalA === canonicalB) return true;

  const a = normalizeFoodPhrase(nameA);
  const b = normalizeFoodPhrase(nameB);
  if (!a || !b) return false;
  if (a === b) return true;

  // A generic "noodle" item can cover the more specific rice-noodle wording.
  const noodleA = /^(rice )?noodle(s)?$/.test(normalizeFoodName(nameA));
  const noodleB = /^(rice )?noodle(s)?( di riso)?$/.test(normalizeFoodName(nameB));
  return noodleA && noodleB;
}
