import React, { useEffect, useState } from "react";
import AppSelect from "../../../shared/ui/AppSelect";
import { getActiveSeason } from "../../../lib/seasonScope";
import { groupOverallResults } from "../../../lib/resultsProcessing";
import { finalProgram, scoreFinalRound } from "../../../lib/finalScoring.mjs";
import supabase from "../../../lib/supabase/client";

const blank = { presence: {}, scores: {}, rounds: [], matches: {} };

export default function FinaleTab() {
  const [season] = useState(getActiveSeason);
  const [groups, setGroups] = useState({});
  const [category, setCategory] = useState("");
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  const [state,setState] = useState(blank);
  const key = "rtliga.admin.finale.v1:"+season+":"+category;
  const load = async () => {
    setLoading(true); setError("");
    try {
      const {data,error: err} = await supabase.rpc("get_public_closed_results",{p_saison:String(season)});
      if (err || !Array.isArray(data)) throw Error("Geschlossene Saisonergebnisse konnten nicht geladen werden.");
      setGroups(groupOverallResults(data,[1,2,3,4,5,6,7,8,9]));
    } catch (e) { setError(e.message); } finally {setLoading(false);}
  };
  useEffect(() => { void load(); }, [season]); // season stays fixed while this tab is open
  const select = value => {
    setCategory(value); setError("");
    try { setState(JSON.parse(localStorage.getItem("rtliga.admin.finale.v1:"+season+":"+value)) || blank); }
    catch { setState(blank); setError("Der lokale Finalstand konnte nicht geladen werden."); }
  };
  const save = next => {
    try { localStorage.setItem(key,JSON.stringify(next)); setState(next); setError(""); }
    catch { setError("Der Finalstand konnte in diesem Browser nicht gespeichert werden."); }
  };
  const candidates = (groups[category] || []).map((r,i) => ({
    ...r, id:JSON.stringify([r.vorname,r.nachname,r.verein]), seed:i+1,
  }));
  const present = candidates.filter(r => state.presence[r.id] === "yes").slice(0,7);
  const considered = candidates.slice(0, present.length===7 ? present.at(-1).seed : candidates.length);
  const equalBoundary = candidates[6] && candidates[7] && candidates[6].gesamt === candidates[7].gesamt
    || present.length===7 && candidates[present.at(-1).seed]?.gesamt===present.at(-1).gesamt;
  const roster = state.roster || present;
  const program = finalProgram(roster.length,category==="Schüler");
  const latest = state.rounds.at(-1);
  const active = latest?.remaining || roster.map(r=>r.id);
  const nameof = id => {const r=roster.find(x=>x.id===id); return r ? r.vorname+" "+r.nachname : "";};
  const done = Boolean(state.roster) && state.rounds.length===program.length;
  const finish = () => {
    try {
      const rows = scoreFinalRound(active,state.scores,Object.fromEntries((latest?.rows||[]).map(r=>[r.id,r.total])));
      const remaining = rows.slice(0, roster.length>=4 ? active.length-1 : active.length).map(r=>r.id);
      save({...state,scores:{},rounds:[...state.rounds,{rows,remaining}]});
    } catch(e) {setError(e.message);}
  };
  const matches = state.matches;
  const four = active.length===4;
  const pairings = four ? [
    ["semi1","Halbfinale 1",active[0],active[3]],
    ["semi2","Halbfinale 2",active[1],active[2]],
    ["gold","Goldmatch",matches.semi1,matches.semi2],
    ["bronze","Bronzematch", [active[0],active[3]].find(id=>id!==matches.semi1 && matches.semi1),[active[1],active[2]].find(id=>id!==matches.semi2 && matches.semi2)],
  ] : [["gold","Goldmatch",active[0],active[1]]];
  return <div className="space-y-5">
    <p className="rounded-2xl bg-indigo-50 p-4 text-sm">Saison {season}. Grundlage: beste sechs Ergebnisse aus geschlossenen Runden in den derzeitigen Ligaklassen. Der Finalstand wird lokal in diesem Browser gespeichert.</p>
    <div className="flex flex-wrap gap-3"><label>Wertungsklasse <AppSelect className="input" value={category} onChange={e=>select(e.target.value)}>
      <option value="">Bitte auswählen</option>{Object.keys(groups).map(c=><option key={c}>{c}</option>)}
    </AppSelect></label><button className="btn btn-secondary" disabled={loading} onClick={load}>{loading?"Lädt …":"Rangliste neu laden"}</button></div>
    {category && !state.roster && <>
      <div className="table-wrap"><table className="table"><thead><tr>{["Reihenfolge","Name","Verein","Liga gesamt","Start"].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>
      {considered.map(r=><tr key={r.id}><td>{r.seed}</td><td>{r.vorname} {r.nachname}</td><td>{r.verein}</td><td>{r.gesamt}</td><td><AppSelect className="input" aria-label={"Start: "+r.vorname+" "+r.nachname} value={state.presence[r.id]||""} onChange={e=>save({...state,boundaryConfirmed:false,presence:{...state.presence,[r.id]:e.target.value}})}><option value="">Offen</option><option value="yes">Ja</option><option value="no">Nein</option></AppSelect></td></tr>)}
      </tbody></table></div>
      {equalBoundary && <p className="rounded-2xl bg-amber-50 p-4">Ringgleichheit an der Qualifikations- oder Nachrückgrenze. Die Reihenfolge der Namen entscheidet nicht. <label className="block mt-2"><input type="checkbox" checked={Boolean(state.boundaryConfirmed)} onChange={e=>save({...state,boundaryConfirmed:e.target.checked})} /> Startberechtigung der Ringgleichen geprüft und Auswahl bestätigt</label></p>}
      <button className="btn btn-primary" disabled={loading || !present.length || considered.some(r=>!state.presence[r.id]) || (equalBoundary && !state.boundaryConfirmed)} onClick={()=>save({...state,roster:present})}>Startliste bestätigen ({present.length} von 7)</button>
    </>}
    {state.roster && <p className="font-semibold">{roster.length} Starter: {roster.map(r=>nameof(r.id)).join(", ")}</p>}
    {state.rounds.map(({rows},i)=><section className="card p-4" key={i}><h3 className="font-bold">{i+1}. Durchgang: {program[i]}</h3>
      <div className="table-wrap"><table className="table"><thead><tr>{["Name","Serie 1","Serie 2","Ringe","Punkte","Punkte gesamt"].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
        {rows.map(r=><tr key={r.id}><td>{nameof(r.id)}</td><td>{r.first}</td><td>{r.last}</td><td>{r.rings}</td><td>{r.points}</td><td>{r.total}</td></tr>)}
      </tbody></table></div></section>)}
    {state.roster && !done && <section className="card p-4"><h3 className="font-bold">{state.rounds.length+1}. Durchgang: {program[state.rounds.length]}</h3>
      <p className="my-2 text-sm">Zwei Zehnerserien. Stechplatz 1 ist der beste Platz im jeweiligen Stechen.</p>
      <div className="table-wrap"><table className="table"><thead><tr>{["Name","Serie 1","Serie 2","Ringe","Stechplatz Ringe","Stechplatz Punkte"].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
        {active.map(id=><tr key={id}><td>{nameof(id)}</td>{[0,1,2,3].map(i=> {
          const values=state.scores[id]||["","","",""];
          return <React.Fragment key={i}>{i===2 && <td>{values[0]!=="" && values[1]!=="" ? Number(values[0])+Number(values[1]):"–"}</td>}<td><input className="input min-w-20" type="number" min={i<2?0:1} max={i<2?100:7} step="1" aria-label={nameof(id)+" "+["Serie 1","Serie 2","Stechplatz Ringe","Stechplatz Punkte"][i]} value={values[i]} onChange={e=>{const next=[...values];next[i]=e.target.value;save({...state,scores:{...state.scores,[id]:next}});}} /></td></React.Fragment>;
        })}</tr>)}
      </tbody></table></div><button className="btn btn-primary mt-3" onClick={finish}>Durchgang abschließen</button></section>}
    {done && <section className="card space-y-3 p-4"><h3 className="font-bold">Medaillenmatches {category==="Schüler" ? "(Langsamlauf)" : ""}</h3>
      {roster.length===1 && <p>Gold: {nameof(roster[0].id)}</p>}
      {pairings.filter(([, ,a,b])=>a&&b).map(([id,label,a,b])=><div key={id} className="rounded-2xl border p-3">
        <p>{label}: {nameof(a)} gegen {nameof(b)}</p>
        <label>Sieger <AppSelect className="input" value={matches[id]||""} onChange={e=>{
          const next={...matches,[id]:e.target.value}; if(id.startsWith("semi")) {delete next.gold;delete next.bronze;} save({...state,matches:next});
        }}><option value="">Bitte auswählen</option>{[a,b].map(p=><option value={p} key={p}>{nameof(p)}</option>)}</AppSelect></label>
        {id==="gold" && matches.gold && <p>Gold: {nameof(matches.gold)} · Silber: {nameof(matches.gold===a?b:a)}</p>}
        {id==="bronze" && matches.bronze && <p>Bronze: {nameof(matches.bronze)}</p>}
      </div>)}
      {!four && active[2] && <p>Bronze: {nameof(active[2])}</p>}
    </section>}
    {error && <p role="alert" className="rounded-2xl bg-rose-50 p-4 text-rose-800">{error}</p>}
  </div>;
}
