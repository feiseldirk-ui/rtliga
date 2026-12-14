import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import supabase from "../../../lib/supabase/client";
import { clearVereinSession, readVereinSession } from "../../../lib/storage/vereinSession";
import { stopGlobalAudio } from "../../../shared/media/audioPlayer";
import { waitForSession } from "../../../lib/authReady";
import { logError } from "../../../lib/logger";
import { getActiveSeason, seasonOrNullFilter } from "../../../lib/seasonScope";
import { clubSessionApi, notifyClubSessionFailure } from "../../../lib/vereinSessionLock";
import { endClubSession } from "../../../lib/clubSessionCore";

import { classifyDsbAgeGroup } from "../../../lib/dsbAgeGroups.mjs";
import TeilnehmerPanel from "../../../shared/ui/dashboard/TeilnehmerPanel";
import MediaPanel from "../../../shared/ui/dashboard/MediaPanel";
import WkTimeWindowsModal from "../../../shared/ui/WkTimeWindowsModal";
import BrandMark from "../../../shared/ui/BrandMark";
import FeedbackDialog from "../../../shared/feedback/FeedbackDialog";
import ConfirmDialog from "../../../shared/ui/ConfirmDialog";

import VereinErgebnisseEintragen from "./VereinErgebnisseEintragen";
import VereinErgebnisseAnzeigen from "./VereinErgebnisseAnzeigen";
import GesamtergebnisseTab from "./GesamtergebnisseTab";
import VereinRundenprotokollTab from "./VereinRundenprotokollTab";

const ALTERS_KLASSEN = ["Schüler", "Jugend", "Junioren", "Damen", "Herren", "Altersklasse"];


function UnsavedChangesModal({ open, actionType, onSave, onDiscard, onCancel, busy = false }) {
  if (!open) return null;

  const heading = actionType === "logout" ? "Ungespeicherte Änderungen vor dem Verlassen" : "Ungespeicherte Änderungen vor dem Bereichswechsel";
  const body = actionType === "logout"
    ? "Es gibt noch ungespeicherte Änderungen im geöffneten Eingabebereich. Du kannst jetzt speichern, die Änderungen verwerfen oder im Vereinsbereich bleiben."
    : "Es gibt noch ungespeicherte Änderungen im geöffneten Eingabebereich. Du kannst jetzt speichern, die Änderungen verwerfen oder im aktuellen Bereich bleiben.";

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-zinc-950/55 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-[28px] border border-zinc-200 bg-white p-6 shadow-[0_24px_80px_rgba(15,23,42,0.28)]">
        <div className="flex items-start gap-4">
          <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.66 18h16.68a1 1 0 00.87-1.5l-7.5-13a1 1 0 00-1.74 0z" />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-xl font-semibold text-zinc-950">{heading}</h3>
            <p className="mt-2 text-sm leading-6 text-zinc-600">{body}</p>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <button
            type="button"
            className="btn btn-primary !min-h-[48px] !rounded-2xl !px-5"
            onClick={onSave}
            disabled={busy}
          >
            {busy ? "Speichert…" : "Speichern und fortfahren"}
          </button>
          <button
            type="button"
            className="btn btn-secondary !min-h-[48px] !rounded-2xl !px-5"
            onClick={onDiscard}
            disabled={busy}
          >
            Änderungen verwerfen
          </button>
          <button
            type="button"
            className="btn btn-secondary !min-h-[48px] !rounded-2xl !px-5"
            onClick={onCancel}
            disabled={busy}
          >
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  );
}


function keyName(vorname, nachname) {
  return `${(vorname || "").trim().toLowerCase()}|${(nachname || "")
    .trim()
    .toLowerCase()}`;
}

function withTimeout(promise, timeoutMs = 15000) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error("timeout")), timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => {
    window.clearTimeout(timeoutId);
  });
}

export default function VereinStart() {
  const navigate = useNavigate();

  const [verein, setVerein] = useState(null);
  const [activeTab, setActiveTab] = useState("teilnehmer");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const unsavedChangesRef = useRef(false);
  const teilnehmerRequestIdRef = useRef(0);
  const [pendingAction, setPendingAction] = useState(null);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [unsavedActionBusy, setUnsavedActionBusy] = useState(false);
  const unsavedActionsRef = useRef({
    save: async () => true,
    discard: async () => true,
  });

  const [teilnehmer, setTeilnehmer] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState("");
  const [zeitfensterOpen, setZeitfensterOpen] = useState(false);
  const [zeitfenster, setZeitfenster] = useState([]);
  const [zeitfensterLoading, setZeitfensterLoading] = useState(false);
  const [zeitfensterError, setZeitfensterError] = useState("");
  const [zeitfensterCurrentTime, setZeitfensterCurrentTime] = useState(() => Date.now());
  const [zeitfensterSeason, setZeitfensterSeason] = useState(() => getActiveSeason());
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [participantToDelete, setParticipantToDelete] = useState(null);

  const [form, setForm] = useState({
    vorname: "",
    name: "",
    altersklasse: "",
  });

  const [bearbeiteId, setBearbeiteId] = useState(null);

  useEffect(() => {
    const init = async () => {
      const gespeicherterVerein = readVereinSession();
      if (!gespeicherterVerein) {
        navigate("/login");
        return;
      }

      const v = { ...gespeicherterVerein, ...(verein || {}) };
      setVerein(v);

      const session = await waitForSession(4000);
      if (!session) {
        clearVereinSession();
        navigate("/login");
        return;
      }

      await fetchTeilnehmerMitErgebnisStatus(v);
    };

    init();
    return () => {
      teilnehmerRequestIdRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  useEffect(() => {
    const handleBeforeUnload = (event) => {
      if (!hasUnsavedChanges) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!zeitfensterOpen) return undefined;
    const timer = window.setInterval(() => setZeitfensterCurrentTime(Date.now()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, [zeitfensterOpen]);

  const handleDirtyChange = (next) => {
    const value = !!next;
    unsavedChangesRef.current = value;
    setHasUnsavedChanges(value);
  };

  const registerUnsavedActions = (actions) => {
    unsavedActionsRef.current = actions || {
      save: async () => true,
      discard: async () => true,
    };
  };


  const openZeitfenster = async () => {
    setZeitfensterCurrentTime(Date.now());
    setZeitfensterOpen(true);
    setZeitfensterLoading(true);
    setZeitfensterError("");

    const session = await waitForSession(4000);
    if (!session) {
      setZeitfensterLoading(false);
      setZeitfensterError("Zeitfenster konnten nicht geladen werden. Bitte den Vereinsbereich erneut öffnen.");
      return;
    }

    try {
      const activeSeason = getActiveSeason();
      setZeitfensterSeason(activeSeason);
      const { data, error } = await withTimeout(
        seasonOrNullFilter(
          supabase.from("zeitfenster").select("wettkampf,start,ende").order("wettkampf", { ascending: true }),
          activeSeason,
        ),
      );
      if (error) throw error;
      setZeitfenster(data || []);
    } catch (error) {
      logError(`Zeitfensterübersicht konnte nicht geladen werden: ${error?.message || "unbekannter Fehler"}`);
      setZeitfensterError("Zeitfenster konnten nicht geladen werden. Bitte später erneut versuchen.");
    } finally {
      setZeitfensterLoading(false);
    }
  };

  const finalizePendingAction = async (action) => {
    if (!action) return;

    if (action.type === "tab") {
      setActiveTab(action.nextTab);
      return;
    }

    if (action.type === "logout") {
      try {
        stopGlobalAudio();
        window.dispatchEvent(new Event("rtliga-club-session-ended"));
        await endClubSession(supabase, clubSessionApi, verein.id, readVereinSession()?.identity);
        clearVereinSession();
        navigate("/", { replace: true });
        window.setTimeout(() => {
          window.location.assign(import.meta.env.BASE_URL || "/");
        }, 20);
      } catch {
        setSessionNotice("Abmelden konnte nicht bestätigt werden. Bitte Verbindung prüfen und erneut auf Verlassen klicken.");
      }
    }
  };

  const requestTabChange = (nextTab) => {
    if (nextTab === activeTab) return;

    if (unsavedChangesRef.current || hasUnsavedChanges) {
      setPendingAction({ type: "tab", nextTab });
      setShowUnsavedModal(true);
      return;
    }

    setActiveTab(nextTab);
  };

  const requestLogout = () => {
    if (unsavedChangesRef.current || hasUnsavedChanges) {
      setPendingAction({ type: "logout" });
      setShowUnsavedModal(true);
      return;
    }

    finalizePendingAction({ type: "logout" });
  };

  const handleModalCancel = () => {
    if (unsavedActionBusy) return;
    setShowUnsavedModal(false);
    setPendingAction(null);
  };

  const handleModalSave = async () => {
    setUnsavedActionBusy(true);
    try {
      const ok = await (unsavedActionsRef.current.save?.() ?? true);
      if (!ok) return;
      unsavedChangesRef.current = false;
      setHasUnsavedChanges(false);
      const action = pendingAction;
      setShowUnsavedModal(false);
      setPendingAction(null);
      await finalizePendingAction(action);
    } finally {
      setUnsavedActionBusy(false);
    }
  };

  const handleModalDiscard = async () => {
    setUnsavedActionBusy(true);
    try {
      await (unsavedActionsRef.current.discard?.() ?? true);
      unsavedChangesRef.current = false;
      setHasUnsavedChanges(false);
      const action = pendingAction;
      setShowUnsavedModal(false);
      setPendingAction(null);
      await finalizePendingAction(action);
    } finally {
      setUnsavedActionBusy(false);
    }
  };

  const fetchTeilnehmerMitErgebnisStatus = async (vereinObj) => {
    const requestId = teilnehmerRequestIdRef.current + 1;
    teilnehmerRequestIdRef.current = requestId;
    setLoading(true);

    const vereinId = vereinObj?.id;
    const vereinsname = vereinObj?.vereinsname;

    if (!vereinId || !vereinsname) {
      if (requestId === teilnehmerRequestIdRef.current) {
        setTeilnehmer([]);
        setLoading(false);
      }
      return;
    }

    try {
      const session = await waitForSession(4000);
      if (requestId !== teilnehmerRequestIdRef.current) return;
      if (!session) throw new Error("session-timeout");

      const activeSeason = getActiveSeason();
      const [{ data: teiln, error: teilnErr }, { data: erg, error: ergErr }] = await withTimeout(
        Promise.all([
          seasonOrNullFilter(
            supabase
              .from("verein_teilnehmer")
              .select(activeSeason >= 2027 ? "id, vorname, name, altersklasse, geburtsjahr, geschlecht" : "id, vorname, name, altersklasse")
              .eq("verein_id", vereinId),
            activeSeason,
          ),
          seasonOrNullFilter(
            supabase
              .from("verein_ergebnisse")
              .select("vorname, nachname, verein")
              .eq("verein", vereinsname),
            activeSeason,
          ),
        ]),
      );

      if (requestId !== teilnehmerRequestIdRef.current) return;
      if (teilnErr) throw teilnErr;

      const teilnehmerListe = teiln || [];
      if (ergErr) {
        logError("Ergebnisstatus konnte nicht geladen werden.");
        setTeilnehmer(teilnehmerListe.map((t) => ({ ...t, hatErgebnisse: false })));
        return;
      }

      const ergSet = new Set((erg || []).map((r) => keyName(r.vorname, r.nachname)));
      setTeilnehmer(teilnehmerListe.map((t) => ({
        ...t,
        hatErgebnisse: ergSet.has(keyName(t.vorname, t.name)),
      })));
    } catch {
      if (requestId !== teilnehmerRequestIdRef.current) return;
      logError("Teilnehmer konnten nicht geladen werden.");
      setTeilnehmer([]);
    } finally {
      if (requestId === teilnehmerRequestIdRef.current) setLoading(false);
    }
  };

  const stats = useMemo(() => {
    const total = teilnehmer.length;
    const mitErgebnissen = teilnehmer.filter((t) => t.hatErgebnisse).length;
    const ohneErgebnisse = total - mitErgebnissen;
    return { total, mitErgebnissen, ohneErgebnisse };
  }, [teilnehmer]);


  const refresh = async () => {
    const gespeicherterVerein = readVereinSession();
    if (!gespeicherterVerein) return;
    await fetchTeilnehmerMitErgebnisStatus({ ...gespeicherterVerein, ...(verein || {}) });
  };

  const season = getActiveSeason();
  const automatic = season >= 2027;
  const classification = classifyDsbAgeGroup(season, form.geburtsjahr, form.geschlecht);
  const classificationPayload = () => automatic ? {
    geburtsjahr: Number(form.geburtsjahr), geschlecht: form.geschlecht,
    altersklasse: classification.leagueClass,
  } : { altersklasse: form.altersklasse };
  const missingDetails = automatic ? teilnehmer.filter(t => !classifyDsbAgeGroup(season, t.geburtsjahr, t.geschlecht)) : [];
  const onAdd = async () => {
    if (!verein) return;

    const vorname = form.vorname.trim();
    const name = form.name.trim();
    const altersklasse = automatic ? classification?.leagueClass : form.altersklasse?.trim();

    if (!vorname || !name || !altersklasse) return;
    setSessionNotice("");

    const { error } = await supabase.from("verein_teilnehmer").insert({
      vorname,
      name,
      ...classificationPayload(),
      ...(automatic ? { saison: String(season) } : {}),
      verein_id: verein.id,
    });

    if (error) {
      notifyClubSessionFailure(error);
      setSessionNotice("Teilnehmer wurde nicht gespeichert. Bitte Verbindung und Vereinssitzung prüfen.");
      logError("Teilnehmer konnte nicht hinzugefügt werden.");
      return;
    }

    setForm({ vorname: "", name: "", altersklasse: "" });
    await refresh();
  };

  const onEdit = (t) => {
    setBearbeiteId(t.id);
    setForm({
      vorname: t.vorname ?? "",
      name: t.name ?? "",
      altersklasse: t.altersklasse ?? "",
      geburtsjahr: String(t.geburtsjahr ?? ""),
      geschlecht: t.geschlecht ?? "",
    });
  };

  const onUpdate = async () => {
    if (!verein || !bearbeiteId || (automatic && !classification)) return;
    setSessionNotice("");

    const { error } = await supabase
      .from("verein_teilnehmer")
      .update({
        vorname: form.vorname.trim(),
        name: form.name.trim(),
        ...classificationPayload(),
      })
      .eq("id", bearbeiteId)
      .select("id")
      .single();

    if (error) {
      notifyClubSessionFailure(error);
      setSessionNotice("Änderung wurde nicht bestätigt. Bitte Verbindung und Vereinssitzung prüfen.");
      logError("Teilnehmer konnte nicht aktualisiert werden.");
      return;
    }

    setBearbeiteId(null);
    setForm({ vorname: "", name: "", altersklasse: "" });
    await refresh();
  };

  const onCancelEdit = () => {
    setBearbeiteId(null);
    setForm({ vorname: "", name: "", altersklasse: "" });
  };

  const onDelete = async (id, confirmed = false) => {
    if (!verein) return;
    if (!confirmed) {
      setParticipantToDelete(teilnehmer.find((row) => row.id === id) || { id });
      return;
    }
    setSessionNotice("");

    const { error } = await supabase
      .from("verein_teilnehmer")
      .delete()
      .eq("id", id)
      .select("id")
      .single();

    if (error) {
      notifyClubSessionFailure(error);
      setSessionNotice("Entfernen wurde nicht bestätigt. Bitte Verbindung und Vereinssitzung prüfen.");
      logError("Teilnehmer konnte nicht gelöscht werden.");
      return;
    }

    await refresh();
  };

  const gesperrtFn = (t) => !!t.hatErgebnisse;

  if (!verein) return null;

  const tabItems = [
    { key: "teilnehmer",  label: "Teilnehmer",   short: "Teiln." },
    { key: "ergebnisse",  label: "Erfassen",      short: "Erfassen" },
    { key: "meine",       label: "Meine Ergebn.", short: "Meine" },
    { key: "protokolle",  label: "Protokolle",    short: "Proto." },
    { key: "gesamt",      label: "Rangliste",     short: "Rang." },
  ];
  const feedbackAreaByTab = {
    teilnehmer: "Teilnehmer",
    ergebnisse: "Ergebnisse erfassen",
    meine: "Meine Ergebnisse",
    protokolle: "Rundenprotokolle",
    gesamt: "Rangliste / Gesamtergebnisse",
  };
  const activeFeedbackArea = feedbackAreaByTab[activeTab] || "Vereinsbereich allgemein";

  return (
    <div className="min-h-screen bg-zinc-50">
      {sessionNotice && <div role="alert" className="m-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{sessionNotice}</div>}

      {/* ── Sticky Header ─────────────────────────────────────────── */}
      <div className="sticky top-0 z-40 bg-white border-b border-zinc-200 shadow-[0_2px_12px_rgba(15,23,42,0.06)]">

        {/* Farbstreifen oben */}
        <div className="h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-emerald-500" />

        <div className="mx-auto max-w-[1400px] px-3 sm:px-5 lg:px-8">

          {/* Hauptzeile: Logo · Name · Logout */}
          <div className="flex items-center justify-between gap-3 py-2.5">

            {/* Links: Vereinsname */}
            <div className="flex items-center gap-2.5 min-w-0">
              <BrandMark className="h-auto w-[92px] shrink-0 sm:w-32" />
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-indigo-500 leading-none">Vereinsbereich</p>
                <h1 className="text-base font-bold text-zinc-900 truncate leading-tight mt-0.5">{verein.vereinsname}</h1>
              </div>
            </div>

            {/* Mitte: Stats als kleine Badges */}
            <div className="hidden md:flex items-center gap-1.5 shrink-0">
              <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-semibold text-zinc-600">
                {stats.total} Teiln.
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                {stats.mitErgebnissen} mit Erg.
              </span>
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                {stats.ohneErgebnisse} offen
              </span>
            </div>

            {/* Rechts: Media-Chips + Logout */}
            <div className="flex items-center gap-2 shrink-0">
              <MediaPanel compact showIntro={false} filterType="audio" areaLabel="Audio" />
              <MediaPanel compact showIntro={false} filterType="video" areaLabel="Video" />
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 active:scale-95"
                onClick={requestLogout}
              >
                <span className="text-sm leading-none">⏻</span>
                <span className="hidden sm:inline">Verlassen</span>
              </button>
            </div>
          </div>

          {/* Tab-Zeile: horizontal scrollbar, kein Wrap */}
          <div className="flex items-center gap-1 pb-2 overflow-x-auto scrollbar-none -mx-1 px-1">
            {tabItems.map((t) => {
              const isActive = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => requestTabChange(t.key)}
                  aria-pressed={isActive}
                  className={[
                    "shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-all duration-150",
                    isActive
                      ? "bg-indigo-600 text-white shadow-[0_4px_14px_rgba(99,102,241,0.35)]"
                      : "border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-200 hover:text-indigo-700 hover:bg-indigo-50/60",
                  ].join(" ")}
                >
                  <span className="sm:hidden">{t.short}</span>
                  <span className="hidden sm:inline">{t.label}</span>
                </button>
              );
            })}


            <button
              type="button"
              onClick={openZeitfenster}
              className="shrink-0 whitespace-nowrap rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
            >
              <span className="mr-1.5" aria-hidden="true">◷</span>
              WK-Zeitfenster
            </button>

            {/* Stats mobil – ganz rechts in der Tab-Zeile */}
            <div className="ml-auto flex md:hidden items-center gap-1 shrink-0 pl-2">
              <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-semibold text-zinc-600">
                {stats.total}
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                {stats.mitErgebnissen}✓
              </span>
            </div>
          </div>
        </div>
      </div>
      {/* ── Ende Header ────────────────────────────────────────────── */}

      {/* Hauptinhalt */}
      <div className="mx-auto max-w-[1400px] px-3 py-5 sm:px-5 lg:px-8">
        <div className="space-y-5">
          {activeTab === "teilnehmer" && (
            <TeilnehmerPanel
              teilnehmer={teilnehmer}
              form={form}
              setForm={setForm}
              bearbeiteId={bearbeiteId}
              onAdd={onAdd}
              onUpdate={onUpdate}
              onCancelEdit={onCancelEdit}
              onEdit={onEdit}
              onDelete={onDelete}
              gesperrtFn={gesperrtFn}
              altersklassen={ALTERS_KLASSEN}
              automatic={automatic}
              classification={classification}
              season={season}
              loading={loading}
            />
          )}

          {activeTab === "ergebnisse" && missingDetails.length > 0 && (
            <div role="status" className="card border border-amber-200 bg-amber-50 p-4">
              <p>Bitte Geburtsjahr und Geschlecht ergänzen. Danach ist die Ergebniseingabe für diese Schützen möglich.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {missingDetails.map(t => <button key={t.id} type="button" className="btn btn-secondary" onClick={() => { onEdit(t); requestTabChange("teilnehmer"); }}>{t.vorname} {t.name}: Angaben ergänzen</button>)}
              </div>
            </div>
          )}
          {activeTab === "ergebnisse" && (
            <VereinErgebnisseEintragen
              verein={verein}
              teilnehmer={teilnehmer.filter(t => !missingDetails.includes(t))}
              refreshTeilnehmer={refresh}
              onDirtyChange={handleDirtyChange}
              onRegisterUnsavedActions={registerUnsavedActions}
            />
          )}

          {activeTab === "meine" && <VereinErgebnisseAnzeigen verein={verein} />}

          {activeTab === "protokolle" && <VereinRundenprotokollTab verein={verein} />}

          {activeTab === "gesamt" && <GesamtergebnisseTab />}
        </div>
      </div>

      <WkTimeWindowsModal
        open={zeitfensterOpen}
        onClose={() => setZeitfensterOpen(false)}
        zeitfenster={zeitfenster}
        loading={zeitfensterLoading}
        error={zeitfensterError}
        currentTime={zeitfensterCurrentTime}
        season={zeitfensterSeason}
      />

      <UnsavedChangesModal
        open={showUnsavedModal}
        actionType={pendingAction?.type}
        onSave={handleModalSave}
        onDiscard={handleModalDiscard}
        onCancel={handleModalCancel}
        busy={unsavedActionBusy}
      />

      <button
        type="button"
        onClick={() => setFeedbackOpen(true)}
        className="fixed bottom-4 right-4 z-30 inline-flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-[0_12px_32px_rgba(15,23,42,0.32)] transition hover:-translate-y-0.5 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 active:translate-y-0 sm:bottom-6 sm:right-6"
        aria-label="Fehler oder Hinweis melden"
      >
        <span aria-hidden="true">✎</span>
        <span>Fehler oder Hinweis melden</span>
      </button>

      <FeedbackDialog
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        verein={verein}
        area={activeFeedbackArea}
      />
      <ConfirmDialog
        open={Boolean(participantToDelete)}
        title="Teilnehmer wirklich löschen?"
        message={participantToDelete ? `${participantToDelete.vorname || ""} ${participantToDelete.name || ""}\n\nDer Teilnehmer wird aus dem Verein entfernt. Diese Aktion kann nicht rückgängig gemacht werden.`.trim() : ""}
        confirmLabel="Teilnehmer löschen"
        tone="danger"
        onCancel={() => setParticipantToDelete(null)}
        onConfirm={() => {
          const id = participantToDelete?.id;
          setParticipantToDelete(null);
          if (id) onDelete(id, true);
        }}
      />
    </div>
  );
}
