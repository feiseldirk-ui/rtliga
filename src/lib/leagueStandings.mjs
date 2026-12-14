// Deutsche Online-Liga 2025, Abschnitt "Modus", mit angepasster Mindestzahl für 2027.
export const MIN_LEAGUE_ENTRANTS = 7;
export function resolveLeagueStandings(season, firstResultEntrants) {
  if (!Number.isInteger(season) || season < 2027 || season > 9999) {
    throw new RangeError("Diese Wertungsregel gilt erst ab Saison 2027.");
  }
  const unique = new Map();
  for (const { id, leagueClass, sex } of firstResultEntrants) {
    if (id == null || id === "" || !["m", "w"].includes(sex) ||
        !["Schüler", "Jugend", "Junioren", "Damen", "Herren", "Altersklasse"].includes(leagueClass) ||
        (leagueClass === "Damen" && sex !== "w") || (leagueClass === "Herren" && sex !== "m")) {
      throw new TypeError("Teilnehmerdaten für die Ligawertung sind unvollständig oder widersprüchlich.");
    }
    const group = ["Damen", "Herren"].includes(leagueClass) ? "Offen" : leagueClass;
    const previous = unique.get(id);
    if (previous && (previous.group !== group || previous.sex !== sex)) {
      throw new TypeError("Widersprüchliche Zuordnung für denselben Teilnehmer.");
    }
    unique.set(id, { group, sex });
  }
  const counts = Object.fromEntries(["Offen", "Junioren", "Altersklasse"].map(group => [group, { m: 0, w: 0 }]));
  for (const { group, sex } of unique.values()) {
    if (group === "Schüler") continue;
    counts.Offen[sex]++;
    if (group === "Junioren" || group === "Altersklasse") counts[group][sex]++;
  }
  const split = group => counts[group].m >= MIN_LEAGUE_ENTRANTS && counts[group].w >= MIN_LEAGUE_ENTRANTS;
  return Array.from(unique, ([id, { group, sex }]) => {
    if (group === "Schüler") return { id, standings: ["Schüler"] };
    const standings = ["Offene Klasse"];
    if (split("Offen")) standings.push(sex === "w" ? "Damen" : "Herren");
    if (group === "Junioren" || group === "Altersklasse") {
      const { m, w } = counts[group];
      if (m + w >= MIN_LEAGUE_ENTRANTS) standings.push(split(group)
        ? group === "Junioren" ? (sex === "w" ? "Juniorinnen" : "Junioren")
          : (sex === "w" ? "Damen-Altersklasse" : "Herren-Altersklasse")
        : group);
    }
    return { id, standings };
  });
}
