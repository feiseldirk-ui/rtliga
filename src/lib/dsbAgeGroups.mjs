// DSB-Klassencodes: Sportordnung 2027, Teil 0, Regel 0.7.1.
// Vereinfachte Liga-Gruppen nach WK-Manager-Referenz, vorbehaltlich der Liga-Ausschreibung.
export function classifyDsbAgeGroup(season, birthYear, sex) {
  if (!/^\d{4}$/.test(String(season)) || !/^\d{4}$/.test(String(birthYear))) return null;
  if (sex !== "m" && sex !== "w") return null;
  const age = Number(season) - Number(birthYear);
  if (Number(season) < 2027 || age < 0 || age > 120) return null;
  const female = sex === "w";
  if (age <= 14) return { code: female ? 21 : 20, leagueClass: "Schüler" };
  if (age <= 16) return { code: female ? 31 : 30, leagueClass: "Jugend" };
  if (age <= 18) return { code: female ? 43 : 42, leagueClass: "Junioren" };
  if (age <= 20) return { code: female ? 41 : 40, leagueClass: "Junioren" };
  const adultCode = age <= 40 ? 10 : age <= 50 ? 12 : age <= 60 ? 14 : age <= 70 ? 16 : 18;
  return { code: adultCode + Number(female), leagueClass: age <= 50 ? (female ? "Damen" : "Herren") : "Altersklasse" };
}
