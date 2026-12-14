export function finalProgram(count, student) {
  const countRounds = count >= 5 ? count - 4 : count >= 3 ? 1 : 0;
  return ["Mix", "Langsamlauf", "Schnelllauf"].slice(0, countRounds)
    .map(name => student ? "Langsamlauf" : name);
}

export function scoreFinalRound(ids, values, previous = {}) {
  const rows = ids.map(id => {
    const [first, last, tie, elimination] = values[id] || [];
    if (![first, last].every(v => /^\d{1,3}$/.test(String(v)) && Number(v) <= 100)) {
      throw new Error("Bitte je zwei vollständige Zehnerserien mit 0 bis 100 Ringen eintragen.");
    }
    return { id, first: +first, last: +last, rings: +first + +last,
      tie: tie === "" || tie == null ? NaN : Number(tie),
      elimination: elimination === "" || elimination == null ? NaN : Number(elimination) };
  });
  const compare = (a,b) => b.rings-a.rings || b.last-a.last || b.first-a.first;
  const validOrder = n => Number.isInteger(n) && n > 0;
  rows.sort((a,b) => compare(a,b) || (a.tie-b.tie || 0));
  for (let i=1;i<rows.length;i++) {
    const a=rows[i-1], b=rows[i];
    if (!compare(a,b) && (!validOrder(a.tie) || !validOrder(b.tie) || a.tie===b.tie)) {
      throw new Error("Ringgleichheit nach Serienvergleich: Stechplatz für alle Ringgleichen eintragen.");
    }
  }
  rows.forEach((row,i) => { row.points=6-i; row.total=(previous[row.id] || 0)+row.points; });
  rows.sort((a,b) => b.total-a.total || (a.elimination-b.elimination || 0));
  for (let i=1;i<rows.length;i++) {
    const a=rows[i-1], b=rows[i];
    if (a.total===b.total && (!validOrder(a.elimination) || !validOrder(b.elimination) || a.elimination===b.elimination)) {
      throw new Error("Gleiche Gesamtpunkte: Stechplatz für die punktgleichen Starter eintragen.");
    }
  }
  return rows.map(({tie,elimination,...row})=>row);
}
