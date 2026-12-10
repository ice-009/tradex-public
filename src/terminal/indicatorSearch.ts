import { INDICATOR_CATEGORIES, type IndicatorDef } from "@/core/indicators/indicators";

// The Indicators dialog's list (issue #164): search across names, short names,
// descriptions and categories, starred favourites first, then the categories,
// then "Tools" (compare a symbol, the anchored-VWAP drawing) that live
// elsewhere but are found from here too. Pure so it can be tested.

export interface DialogTool {
  id: "compare" | "avwap";
  name: string;
  description: string;
  keywords: string;
}

export const DIALOG_TOOLS: DialogTool[] = [
  { id: "compare", name: "Compare symbol", description: "Another symbol over this chart as a % line", keywords: "compare overlay relative strength vs versus percent index" },
  { id: "avwap", name: "Anchored VWAP", description: "Drawing tool: click the bar to anchor it", keywords: "anchored vwap volume weighted average price drawing anchor" },
];

export interface IndicatorGroup {
  title: string;
  items: IndicatorDef[];
}

function matches(text: string, words: string[]) {
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

const wordsOf = (query: string) => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the query must appear in the indicator's name, type, short name, description or category. */
export function indicatorMatches(def: IndicatorDef, query: string, shortName = "") {
  const words = wordsOf(query);
  if (!words.length) return true;
  return matches(`${def.name} ${def.type} ${shortName} ${def.description} ${def.category} ${def.popularInIndia ? "india popular" : ""}`, words);
}

export function toolMatches(tool: DialogTool, query: string) {
  const words = wordsOf(query);
  return !words.length || matches(`${tool.name} ${tool.description} ${tool.keywords}`, words);
}

/** Favourites (in the order starred) first, then each category; an indicator shows once. */
export function indicatorGroups(list: IndicatorDef[], query: string, favorites: string[], shortName: (def: IndicatorDef) => string = () => ""): IndicatorGroup[] {
  const shown = list.filter((def) => indicatorMatches(def, query, shortName(def)));
  const byType = new Map(shown.map((def) => [def.type, def]));
  const starred = favorites.map((type) => byType.get(type)).filter((def): def is IndicatorDef => Boolean(def));
  const groups: IndicatorGroup[] = [{ title: "Favourites", items: starred }];
  for (const category of INDICATOR_CATEGORIES) {
    groups.push({ title: category.title, items: shown.filter((def) => def.category === category.key && !favorites.includes(def.type)) });
  }
  return groups.filter((group) => group.items.length > 0);
}
