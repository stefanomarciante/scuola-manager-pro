import React, { useState, useEffect } from 'react';
import Papa from 'papaparse';
import { doc, getDoc, setDoc, writeBatch } from 'firebase/firestore';
import { db } from '../config/firebaseConfig';
import { logout } from '../services/authService';
import { MAPPA_CLASSI_PLESSI } from '../data/schoolConfig';
import logoApp from '../assets/logo-scuola-manager-pro.png';
import logoChinnici from '../assets/logo_chinnici.png';

const appId = 'orario-scuola-demo'; 
const FASCIE_ORARIE_STANDARD = [
  { label: '1ª', orario: '08:00-08:50' }, { label: '2ª', orario: '08:50-09:40' },
  { label: '3ª', orario: '09:40-10:40' }, { label: '4ª', orario: '10:40-11:40' },
  { label: '5ª', orario: '11:40-12:40' }, { label: '6ª', orario: '12:40-13:30' },
  { label: '7ª', orario: '13:30-14:20' }
];

const DEFAULT_BUDGET = 30;

export default function DashboardPage({ user, userRole }) {
  const [activeTab, setActiveTab] = useState('DASHBOARD');
  const [scheduleDB, setScheduleDB] = useState([]);
  const [contactsDB, setContactsDB] = useState({});
  const [isSyncing, setIsSyncing] = useState(false);

  // === STATI DASHBOARD & ASSENZE ===
  const [targetDateStr, setTargetDateStr] = useState(new Date().toISOString().split('T')[0]);
  const [absentInput, setAbsentInput] = useState('');
  const [absenceMode, setAbsenceMode] = useState('INTERA'); 
  const [selectedPartialHours, setSelectedPartialHours] = useState([]);
  const [absentTeachers, setAbsentTeachers] = useState([]);
  const [substitutionsLog, setSubstitutionsLog] = useState([]);
  const [activeSlotSearch, setActiveSlotSearch] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [incastri, setIncastri] = useState([]);
  const [activeDropdown, setActiveDropdown] = useState(null);

  // === STATI TOOLTIP ORARIO ===
  const [hoveredTeacher, setHoveredTeacher] = useState(null);
  const [hoveredClass, setHoveredClass] = useState(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });

  // === STATI BUDGET E CEDOLINO ===
  const [budgetConfig, setBudgetConfig] = useState({});
  const [editingBudgetPlesso, setEditingBudgetPlesso] = useState(null);
  const [budgetInputValue, setBudgetInputValue] = useState('');
  const [cedolinoPrintTarget, setCedolinoPrintTarget] = useState(null);

  // === STATI ASSEGNAZIONE MANUALE ===
  const [manualSubInput, setManualSubInput] = useState('');
  const [manualSubMode, setManualSubMode] = useState('Cambio Turno');

  // === STATI ASSEMBLEE ===
  const [assembliesDB, setAssembliesDB] = useState([]);
  const [assemblyTeacherInput, setAssemblyTeacherInput] = useState('');
  const [assemblyDateStr, setAssemblyDateStr] = useState(new Date().toISOString().split('T')[0]);

  // === STATI STORICO ===
  const [historicalLogs, setHistoricalLogs] = useState([]);
  const [selectedHistoryDate, setSelectedHistoryDate] = useState(new Date().toISOString().split('T')[0]);

  // === STATI DATABASE ORARI ===
  const [dbMessage, setDbMessage] = useState('');
  const [dbSearchTerm, setDbSearchTerm] = useState('');
  const [dbRuoloTab, setDbRuoloTab] = useState('CURRICULARE'); 
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 25;
  const [editingRow, setEditingRow] = useState(null);
  const [editValue, setEditValue] = useState("");
  const [editingContact, setEditingContact] = useState(false);
  const [contactForm, setContactForm] = useState({ email: '', telefono: '' });

  // === FUNZIONI DI SUPPORTO ===
  const determinaPlessoDaClasse = (classeStr) => {
    if (!classeStr) return null;
    const classeClean = classeStr.toUpperCase().replace(/\s+/g, ' '); 
    const classeNoSpace = classeStr.toUpperCase().replace(/\s+/g, '');

    if (classeClean.includes('POT') || classeClean.includes('DISP')) {
        if (classeClean.includes('LICODIA')) return "SANTA MARIA DI LICODIA";
        if (classeClean.includes('PEDARA')) return "PEDARA";
        if (classeClean.includes('TRECASTAGNI')) return "TRECASTAGNI";
        if (classeClean.includes('PATERNO')) return "PATERNO'";
        if (classeClean.includes('NICOLOSI')) return "NICOLOSI";
    }

    for (const [plesso, classiArray] of Object.entries(MAPPA_CLASSI_PLESSI)) {
      for (const sigla of classiArray) {
        if (classeNoSpace === sigla.toUpperCase().replace(/\s+/g, '')) return plesso;
      }
    }

    const tutteLeSigle = [];
    for (const [plesso, classiArray] of Object.entries(MAPPA_CLASSI_PLESSI)) {
      for (const sigla of classiArray) {
        tutteLeSigle.push({ plesso, siglaClean: sigla.toUpperCase().replace(/\s+/g, '') });
      }
    }
    tutteLeSigle.sort((a, b) => b.siglaClean.length - a.siglaClean.length);

    for (const item of tutteLeSigle) {
      if (classeNoSpace.includes(item.siglaClean)) return item.plesso;
    }

    return null; 
  };

  const getDayName = (dateString) => {
    if (!dateString) return 'LUNEDI';
    const parts = String(dateString).split('-').map(Number);
    const d = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date(dateString);
    const days = ['DOMENICA', 'LUNEDI', 'MARTEDI', 'MERCOLEDI', 'GIOVEDI', 'VENERDI', 'SABATO'];
    return days[d.getDay()];
  };
  const targetDay = getDayName(targetDateStr);
  const assemblyDay = getDayName(assemblyDateStr);

  const cleanStr = (str) => {
    if (!str) return "";
    return String(str).trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['`’´]/g, '').replace(/\s+/g, ' ');  
  };

  const docentiCorrispondono = (docA, docB) => {
    if (!docA || !docB) return false;
    return cleanStr(docA) === cleanStr(docB);
  };

  const classiCorrispondono = (classeA, classeB) => {
    if (!classeA || !classeB) return false;
    const estraiAnima = (testo) => {
      let pulito = testo.toUpperCase().replace(/[\s\.\-_]/g, '').replace(/SOSTEGNO|SOST/g, '');
      let match = pulito.match(/^(\d+[A-Z]+)/);
      return match ? match[1] : pulito;
    };
    return estraiAnima(classeA) === estraiAnima(classeB);
  };

  const formatDataEstesa = (dateStr) => {
    if (!dateStr) return '';
    const parts = String(dateStr).split('-').map(Number);
    const d = parts.length === 3 ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date(dateStr);
    return d.toLocaleDateString('it-IT', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };

  const formatDataBreve = (dateStr) => {
    if (!dateStr) return '';
    const parts = String(dateStr).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateStr;
  };

  const formatOraLabel = (orarioStr) => {
    const fascia = FASCIE_ORARIE_STANDARD.find(f => f.orario === orarioStr);
    return fascia ? fascia.label : orarioStr;
  };

  const timeToMins = (t) => {
    if (!t) return 0;
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const minsToTime = (m) => {
    const h = Math.floor(m / 60).toString().padStart(2, '0');
    const mins = (m % 60).toString().padStart(2, '0');
    return `${h}:${mins}`;
  };

  // === INTESTAZIONE STAMPA CONDIVISA ===
  const renderPrintHeader = (customPlesso = null, alwaysVisible = false) => (
    <div className={`${alwaysVisible ? 'flex' : 'hidden print:flex'} justify-between items-start mb-8 border-b-2 border-black pb-4`}>
        <div className="flex items-center gap-4">
            <img src={logoChinnici} alt="Logo Scuola" className="h-24 w-24 object-contain" />
            <div className="text-left">
                <h1 className="text-md font-bold uppercase leading-tight font-serif">
                    ISTITUTO PROFESSIONALE DI STATO PER I SERVIZI<br/>
                    ALBERGHIERI E TURISTICI<br/>
                    "Rocco Chinnici"<br/>
                    Nicolosi
                </h1>
            </div>
        </div>
        <div className="flex items-center gap-3 text-right">
            <div>
                <h2 className="text-lg font-bold text-teal-600">ScuolaManager Pro</h2>
                <p className="text-xs text-gray-500 uppercase">
                    {customPlesso ? `Plesso: ${customPlesso}` : (userRole?.plesso !== 'NESSUNO' ? `Plesso: ${userRole?.plesso}` : 'Sostituzioni')}
                </p>
            </div>
            <img src={logoApp} alt="Logo App" className="h-14 w-14 object-contain rounded-md shadow-sm" />
        </div>
    </div>
  );

  // === FIREBASE INITIAL LOAD ===
  useEffect(() => {
    const loadData = async () => {
      setIsSyncing(true);
      try {
        const masterRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'plessi_master');
        const masterSnap = await getDoc(masterRef);
        let fullDb = [];
        if (masterSnap.exists()) {
          const data = masterSnap.data();
          if (data.chunks) {
            for(let i=0; i<data.chunks; i++) {
              const chunkRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', `plessi_chunk_${i}`);
              const chunkSnap = await getDoc(chunkRef);
              if(chunkSnap.exists()) fullDb = [...fullDb, ...JSON.parse(chunkSnap.data().data)];
            }
          }
        }
        setScheduleDB(fullDb);

        const contactsRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'contatti_master');
        const contactsSnap = await getDoc(contactsRef);
        if (contactsSnap.exists()) setContactsDB(contactsSnap.data().directory || {});

        const absRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'assenze_master');
        const absSnap = await getDoc(absRef);
        if(absSnap.exists()) setAbsentTeachers(absSnap.data().assenze || []);

        const asmRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'assemblee_master');
        const asmSnap = await getDoc(asmRef);
        if(asmSnap.exists()) setAssembliesDB(asmSnap.data().assemblee || []);

        const histRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'storico_sostituzioni');
        const histSnap = await getDoc(histRef);
        if(histSnap.exists()) {
          const logs = histSnap.data().logs || [];
          setHistoricalLogs(logs);
          setSubstitutionsLog(logs);
        }

        const budRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'budget_config');
        const budSnap = await getDoc(budRef);
        if(budSnap.exists()) setBudgetConfig(budSnap.data().config || {});

      } catch (error) { console.error("Errore Firebase:", error); } 
      finally { setIsSyncing(false); }
    };
    loadData();
  }, []);

  // === SYNC FUNCTIONS ===
  const syncAbsences = async (newArr) => {
    setAbsentTeachers(newArr);
    try { await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'assenze_master'), { assenze: newArr, updatedAt: new Date().toISOString() }); } catch(e) {}
  };

  const syncAssemblies = async (newArr) => {
    setAssembliesDB(newArr);
    try { await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'assemblee_master'), { assemblee: newArr }); } catch(e) {}
  };

  const saveHistoricalLogsToCloud = async (newLogsArray) => {
    try { await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'storico_sostituzioni'), { logs: newLogsArray, updatedAt: new Date().toISOString() }); } catch(e) {}
  };

  const saveContactsToCloud = async (newContactsObj) => {
    try {
        const contactsRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'contatti_master');
        await setDoc(contactsRef, { directory: newContactsObj, updatedAt: new Date().toISOString() });
        setContactsDB(newContactsObj);
        setEditingContact(false);
    } catch (error) {}
  };

  const saveBudgetConfigToCloud = async (newConfigObj) => {
    try {
        const budRef = doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'budget_config');
        await setDoc(budRef, { config: newConfigObj, updatedAt: new Date().toISOString() });
        setBudgetConfig(newConfigObj);
        setEditingBudgetPlesso(null);
    } catch (error) {}
  };

  // === FILTRI DI PLESSO PER LA VISUALIZZAZIONE ===
  const getFilteredScheduleDB = () => {
    if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || userRole?.type === 'GUEST') return scheduleDB;
    return scheduleDB.filter(s => s.plesso === userRole?.plesso);
  };

  const getTeacherSuggestions = (input) => {
    if (!input || input.trim().length < 2) return [];
    const clean = cleanStr(input);
    const activeDb = getFilteredScheduleDB();
    const allTeachers = Array.from(new Set(activeDb.map(s => s.docente).filter(Boolean)));
    return allTeachers.filter(t => cleanStr(t).includes(clean)).sort();
  };

  const activeAbsences = absentTeachers.filter(t => t.dataISO === targetDateStr);
  
  const filteredActiveAbsences = activeAbsences.filter(t => {
    if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || userRole?.type === 'GUEST') return true;
    return scheduleDB.some(s => s.giorno === targetDay && docentiCorrispondono(s.docente, t.nome) && s.plesso === userRole?.plesso);
  });

  const filteredSubstitutionsLog = substitutionsLog.filter(log => {
    if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || userRole?.type === 'GUEST') return true;
    const docenteAppartiene = scheduleDB.some(s => docentiCorrispondono(s.docente, log.docente_assente) && s.plesso === userRole?.plesso);
    return log.plesso === userRole?.plesso && docenteAppartiene;
  });

  const filteredHistoricalLogs = historicalLogs.filter(log => {
    if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || userRole?.type === 'GUEST') return true;
    const docenteAppartiene = scheduleDB.some(s => docentiCorrispondono(s.docente, log.docente_assente) && s.plesso === userRole?.plesso);
    return log.plesso === userRole?.plesso && docenteAppartiene;
  });

  const filteredAssemblyTeachers = (assembliesDB.find(a => a.dataISO === assemblyDateStr)?.docenti || []).filter(t => {
    if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || userRole?.type === 'GUEST') return true;
    return scheduleDB.some(s => s.giorno === assemblyDay && docentiCorrispondono(s.docente, t) && s.plesso === userRole?.plesso);
  });

  // === MOTORE UNICO RECUPERO ORE (PERMESSI EFFETTIVI - RECUPERI EFFETTUATI) ===
  const getRecuperoOreReport = () => {
      const mappa = {};

      // 1. Calcola ore effettive di permesso parziale (deduplicate su data+ora e verificate sull'orario reale)
      absentTeachers.forEach(a => {
          if (a.tipo !== 'PARZIALE') return;
          const key = cleanStr(a.nome);
          if (!key) return;

          if (!mappa[key]) {
              mappa[key] = {
                  docente: key,
                  slotUniciPermesso: new Set(),
                  permessiDettaglio: [],
                  recuperiDettaglio: []
              };
          }

          const uniqueSelected = Array.from(new Set(a.ore || []));
          const giornoPermesso = getDayName(a.dataISO);

          let oreEffettive = uniqueSelected;
          if (scheduleDB.length > 0) {
              const teacherSlotsThatDay = scheduleDB.filter(
                  s => docentiCorrispondono(s.docente, key) && s.giorno === giornoPermesso
              );
              oreEffettive = uniqueSelected.filter(ora => teacherSlotsThatDay.some(s => s.ora === ora));
          }

          oreEffettive.forEach(ora => {
              mappa[key].slotUniciPermesso.add(`${a.dataISO}|${ora}`);
          });

          mappa[key].permessiDettaglio.push({
              id: a.id,
              dataISO: a.dataISO,
              oreEffettive,
              oreSelezionate: uniqueSelected
          });
      });

      // 2. Scala tutte le sostituzioni effettuate in modalità Recupero (incluse bozze correnti)
      substitutionsLog.forEach(log => {
          if (!(log.modalita || '').toUpperCase().includes('RECUPERO')) return;
          const key = cleanStr(log.docente_sostituto);
          if (!key) return;

          if (!mappa[key]) {
              mappa[key] = {
                  docente: key,
                  slotUniciPermesso: new Set(),
                  permessiDettaglio: [],
                  recuperiDettaglio: []
              };
          }

          mappa[key].recuperiDettaglio.push({
              id: log.id,
              dataISO: log.dataISO,
              ora: log.ora,
              classe: log.classe,
              plesso: log.plesso,
              isDraft: !!log.isDraft
          });
      });

      return Object.values(mappa)
          .map(item => {
              const orePermesso = item.slotUniciPermesso.size;
              const oreRecuperate = item.recuperiDettaglio.length;
              const daRendere = Math.max(0, orePermesso - oreRecuperate);
              return {
                  docente: item.docente,
                  orePermesso,
                  oreRecuperate,
                  daRendere,
                  permessiDettaglio: item.permessiDettaglio.sort((a, b) => (b.dataISO || '').localeCompare(a.dataISO || '')),
                  recuperiDettaglio: item.recuperiDettaglio.sort((a, b) => (b.dataISO || '').localeCompare(a.dataISO || ''))
              };
          })
          .sort((a, b) => b.daRendere - a.daRendere || a.docente.localeCompare(b.docente));
  };

  const recuperoOreReport = getRecuperoOreReport();
  const filteredRecuperoOreReport = recuperoOreReport.filter(item => {
      if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || userRole?.type === 'GUEST') return true;
      return scheduleDB.some(s => docentiCorrispondono(s.docente, item.docente) && s.plesso === userRole?.plesso);
  });

  const rimuoviTuttiPermessiDocente = async (docenteNome) => {
      if (!window.confirm(`Vuoi eliminare tutti i permessi parziali registrati per ${docenteNome}?`)) return;
      const updated = absentTeachers.filter(a => !(a.tipo === 'PARZIALE' && docentiCorrispondono(a.nome, docenteNome)));
      await syncAbsences(updated);
  };

  // === CALCOLO BUDGET RENDICONTAZIONE ===
  const getPlessoBudgetMax = (plessoName) => {
      return budgetConfig[plessoName] !== undefined ? budgetConfig[plessoName] : DEFAULT_BUDGET;
  };

  const getBudgetStats = () => {
      const stats = {};
      
      const plessiBase = ["NICOLOSI", "PEDARA", "TRECASTAGNI", "SANTA MARIA DI LICODIA", "PATERNO'"];
      plessiBase.forEach(p => {
          stats[p] = { usate: 0, logs: [], max: getPlessoBudgetMax(p) };
      });

      historicalLogs.filter(log => !log.isDraft && log.modalita && log.modalita.toUpperCase().includes('PAGAMENTO')).forEach(log => {
          if(!stats[log.plesso]) stats[log.plesso] = { usate: 0, logs: [], max: getPlessoBudgetMax(log.plesso) };
          stats[log.plesso].usate += 1;
          stats[log.plesso].logs.push(log);
      });

      if (userRole?.type !== 'VICEPRESIDENZA' && userRole?.plesso !== 'TUTTI' && userRole?.plesso !== 'NESSUNO') {
          const filteredStats = {};
          if (stats[userRole.plesso]) filteredStats[userRole.plesso] = stats[userRole.plesso];
          return filteredStats;
      }
      
      return stats;
  };
  const budgetStats = getBudgetStats();

  const groupPaidLogsByTeacher = (logs) => {
      const grouped = {};
      logs.forEach(log => {
          if (!grouped[log.docente_sostituto]) {
              grouped[log.docente_sostituto] = [];
          }
          grouped[log.docente_sostituto].push(log);
      });
      return Object.entries(grouped).sort((a, b) => a[0].localeCompare(b[0]));
  };

  // === TOOLTIP HANDLERS (DOCENTE E CLASSE) ===
  const handleMouseMove = (e, docente) => {
      if (!docente || docente === 'USCITA ANTICIPATA' || docente === 'INGRESSO POSTICIPATO') return;
      setHoveredClass(null);
      setHoveredTeacher(docente);
      setTooltipPos({ x: e.clientX, y: e.clientY });
  };
  const handleMouseLeave = () => {
      setHoveredTeacher(null);
  };

  const handleClassMouseMove = (e, classe, plesso = null) => {
      if (!classe) return;
      const cUpper = String(classe).toUpperCase().trim();
      if (cUpper.includes('DISP') || cUpper.includes('POT') || cUpper === 'D' || cUpper === 'P') return;
      setHoveredTeacher(null);
      setHoveredClass({ nome: classe, plesso: plesso || determinaPlessoDaClasse(classe) });
      setTooltipPos({ x: e.clientX, y: e.clientY });
  };
  const handleClassMouseLeave = () => {
      setHoveredClass(null);
  };

  const renderTeacherTooltip = () => {
    if (!hoveredTeacher || hoveredTeacher === 'USCITA ANTICIPATA' || hoveredTeacher === 'INGRESSO POSTICIPATO') return null;
    const tSlots = scheduleDB.filter(s => docentiCorrispondono(s.docente, hoveredTeacher));
    const days = ['LUNEDI', 'MARTEDI', 'MERCOLEDI', 'GIOVEDI', 'VENERDI', 'SABATO'];
    const highlightDay = activeTab === 'ASSEMBLEE' ? assemblyDay : targetDay;
    
    const safeX = tooltipPos.x + 300 > window.innerWidth ? Math.max(10, tooltipPos.x - 310) : tooltipPos.x + 15;
    const safeY = tooltipPos.y + 180 > window.innerHeight ? Math.max(10, tooltipPos.y - 190) : tooltipPos.y + 15;

    return (
      <div 
        className="fixed bg-white border-2 border-teal-500 shadow-2xl p-3 rounded-lg z-[9999] pointer-events-none w-72 print:hidden"
        style={{ top: safeY, left: safeX }}
      >
        <div className="flex justify-between items-center border-b border-teal-100 pb-1 mb-2">
          <h4 className="font-bold text-teal-900 text-xs uppercase">{hoveredTeacher}</h4>
          <span className="text-[10px] font-bold bg-teal-50 text-teal-700 px-1.5 py-0.5 rounded">Orario Docente</span>
        </div>
        <div className="text-[11px] space-y-1.5 leading-tight">
          {days.map(d => {
            const daySlots = tSlots.filter(s => s.giorno === d).sort((a,b) => a.ora.localeCompare(b.ora));
            if (daySlots.length === 0) return null;
            const isTargetDay = d === highlightDay;
            return (
              <div key={d} className={`flex gap-2 p-1 rounded ${isTargetDay ? 'bg-teal-50 font-semibold' : ''}`}>
                <span className={`font-bold w-8 ${isTargetDay ? 'text-teal-700' : 'text-gray-700'}`}>{d.substring(0,3)}:</span>
                <span className="text-gray-600 flex-1">
                  {daySlots.map(s => {
                     const fascia = FASCIE_ORARIE_STANDARD.find(f => f.orario === s.ora);
                     const oraLabel = fascia ? fascia.label : s.ora.substring(0,5);
                     return `${oraLabel}(${s.classe})`;
                  }).join(', ')}
                </span>
              </div>
            )
          })}
          {tSlots.length === 0 && <p className="text-gray-400 italic">Nessun orario caricato</p>}
        </div>
      </div>
    );
  };

  const renderClassTooltip = () => {
    if (!hoveredClass || !hoveredClass.nome) return null;
    const baseDb = getFilteredScheduleDB();
    const cSlots = baseDb.filter(s => 
      s.tipologia !== 'A DISPOSIZIONE' &&
      s.tipologia !== 'POTENZIAMENTO' &&
      classiCorrispondono(s.classe, hoveredClass.nome) &&
      (!hoveredClass.plesso || s.plesso === hoveredClass.plesso)
    );
    const days = ['LUNEDI', 'MARTEDI', 'MERCOLEDI', 'GIOVEDI', 'VENERDI', 'SABATO'];
    const highlightDay = activeTab === 'ASSEMBLEE' ? assemblyDay : targetDay;
    const plessoClasse = hoveredClass.plesso || (cSlots.length > 0 ? cSlots[0].plesso : null);

    const safeX = tooltipPos.x + 400 > window.innerWidth ? Math.max(10, tooltipPos.x - 410) : tooltipPos.x + 15;
    const safeY = tooltipPos.y + 260 > window.innerHeight ? Math.max(10, tooltipPos.y - 270) : tooltipPos.y + 15;

    return (
      <div
        className="fixed bg-white border-2 border-[#1a365d] shadow-2xl p-3 rounded-lg z-[9999] pointer-events-none w-96 print:hidden"
        style={{ top: safeY, left: safeX }}
      >
        <div className="flex justify-between items-center border-b border-gray-200 pb-1 mb-2">
          <div>
            <h4 className="font-bold text-[#1a365d] text-xs uppercase">Classe {hoveredClass.nome}</h4>
            {plessoClasse && <span className="text-[9px] font-bold text-gray-400 uppercase">{plessoClasse}</span>}
          </div>
          <span className="text-[10px] font-bold bg-blue-50 text-[#1a365d] px-1.5 py-0.5 rounded">Orario Classe</span>
        </div>
        <div className="text-[11px] space-y-1.5 leading-tight">
          {days.map(d => {
            const daySlots = cSlots.filter(s => s.giorno === d).sort((a,b) => a.ora.localeCompare(b.ora));
            if (daySlots.length === 0) return null;

            const groupedByHour = {};
            daySlots.forEach(s => {
              if (!groupedByHour[s.ora]) groupedByHour[s.ora] = [];
              const docLabel = s.ruolo === 'SOSTEGNO' ? `${s.docente} (S)` : s.docente;
              if (!groupedByHour[s.ora].includes(docLabel)) {
                groupedByHour[s.ora].push(docLabel);
              }
            });

            const sortedHours = Object.keys(groupedByHour).sort((a, b) => a.localeCompare(b));
            const isTargetDay = d === highlightDay;

            return (
              <div key={d} className={`flex gap-2 p-1 rounded ${isTargetDay ? 'bg-blue-50 font-semibold' : ''}`}>
                <span className={`font-bold w-8 shrink-0 ${isTargetDay ? 'text-[#1a365d]' : 'text-gray-700'}`}>{d.substring(0,3)}:</span>
                <span className="text-gray-600 flex-1">
                  {sortedHours.map(ora => {
                    const fascia = FASCIE_ORARIE_STANDARD.find(f => f.orario === ora);
                    const oraLabel = fascia ? fascia.label : ora.substring(0,5);
                    return `${oraLabel}(${groupedByHour[ora].join(' / ')})`;
                  }).join(' · ')}
                </span>
              </div>
            );
          })}
          {cSlots.length === 0 && <p className="text-gray-400 italic">Nessun orario caricato per questa classe</p>}
        </div>
      </div>
    );
  };

  // === LOGICA ASSENZE E SOSTITUZIONI ===
  const togglePartialHour = (orarioStr) => {
    setSelectedPartialHours(prev => prev.includes(orarioStr) ? prev.filter(h => h !== orarioStr) : [...prev, orarioStr]);
  };

  const addAbsentTeacher = () => {
    if(!absentInput) return;
    const cleanName = cleanStr(absentInput);
    const activeDb = getFilteredScheduleDB();

    const docenteEsisteEsatto = activeDb.some(s => docentiCorrispondono(s.docente, cleanName));
    if (!docenteEsisteEsatto) {
        const possibili = getTeacherSuggestions(cleanName);
        if (possibili.length > 0) {
            alert(`Seleziona il nominativo esatto dall'elenco suggerito (${possibili.slice(0, 5).join(', ')}).`);
        } else if (userRole?.type !== 'VICEPRESIDENZA' && userRole?.plesso !== 'TUTTI' && userRole?.type !== 'GUEST') {
            alert(`Operazione negata. Il docente ${cleanName} non ha ore nel plesso di ${userRole?.plesso}.`);
        } else {
            alert(`Il docente ${cleanName} non risulta presente nel database orari.`);
        }
        return;
    }

    let oreDaSalvare = [];
    if (absenceMode === 'PARZIALE') {
        if (selectedPartialHours.length === 0) return alert("Seleziona almeno un'ora.");

        const oreServizioOggi = Array.from(new Set(
            scheduleDB
                .filter(s => docentiCorrispondono(s.docente, cleanName) && s.giorno === targetDay)
                .map(s => s.ora)
        ));

        oreDaSalvare = Array.from(new Set(selectedPartialHours)).filter(ora => oreServizioOggi.includes(ora));

        if (oreDaSalvare.length === 0) {
            const elencoOreOggi = oreServizioOggi.length > 0
                ? oreServizioOggi.sort().map(formatOraLabel).join(', ')
                : 'nessuna ora in servizio';
            alert(`Il docente ${cleanName} non ha servizio nelle ore selezionate di ${targetDay}. Ore di servizio previste: ${elencoOreOggi}.`);
            return;
        }
    }
    
    // Rimuove eventuali record duplicati dello stesso docente nella stessa data e inserisce il record pulito
    const others = absentTeachers.filter(t => !(docentiCorrispondono(t.nome, cleanName) && t.dataISO === targetDateStr));
    const existing = absentTeachers.find(t => docentiCorrispondono(t.nome, cleanName) && t.dataISO === targetDateStr);
    const newRecord = {
        id: existing ? existing.id : crypto.randomUUID(),
        nome: cleanName,
        tipo: absenceMode,
        ore: absenceMode === 'PARZIALE' ? oreDaSalvare : [],
        dataISO: targetDateStr
    };
    
    syncAbsences([...others, newRecord]);
    setAbsentInput(''); setSelectedPartialHours([]); setActiveDropdown(null);
  };

  const getUncoveredSlots = () => {
    const activeDb = getFilteredScheduleDB();
    return activeDb.filter(s => {
      if (s.giorno !== targetDay) return false;
      const absenceRecord = activeAbsences.find(at => docentiCorrispondono(s.docente, at.nome));
      if (!absenceRecord) return false;
      return absenceRecord.tipo === 'INTERA' || absenceRecord.ore.includes(s.ora);
    });
  };

  const openCandidateSearch = (slot) => {
      setActiveSlotSearch(slot);
      setHoveredTeacher(null);
      setHoveredClass(null);
      setActiveDropdown(null);
      setManualSubInput('');
      setManualSubMode('Cambio Turno');
      const activeDb = getFilteredScheduleDB();
      const orariDelGiorno = activeDb.filter(s => s.giorno === targetDay);
      let orariDiQuestaOra = slot.ora === 'Tutto il giorno' ? orariDelGiorno : orariDelGiorno.filter(s => s.ora === slot.ora);
      
      const docentiImpegnati = new Set(orariDiQuestaOra.map(s => cleanStr(s.docente)));
      const docentiGiaAssegnatiOggi = substitutionsLog
          .filter(log => log.dataISO === targetDateStr && log.ora === slot.ora)
          .map(log => cleanStr(log.docente_sostituto));
      docentiGiaAssegnatiOggi.forEach(doc => docentiImpegnati.add(doc));

      let potentialSubstitutes = [];

      // 1. COMPRESENZE, DISPOSIZIONI E POTENZIAMENTI
      orariDiQuestaOra.forEach(slotCorrente => {
          if(docentiGiaAssegnatiOggi.includes(cleanStr(slotCorrente.docente))) return;
          const isAssenteInQuestaOra = activeAbsences.some(at => {
              if (!docentiCorrispondono(slotCorrente.docente, at.nome)) return false;
              if (at.tipo === 'INTERA') return true;
              return at.ore.includes(slotCorrente.ora);
          });
          if (isAssenteInQuestaOra) return;

          const classeStr = (slotCorrente.classe || '').toUpperCase();
          const isDisp = slotCorrente.tipologia === 'A DISPOSIZIONE' || classeStr.includes('DISP') || classeStr === 'D';
          const isPot = slotCorrente.tipologia === 'POTENZIAMENTO' || classeStr.includes('POT') || classeStr === 'P';

          const isStessoPlesso = slotCorrente.plesso === slot.plesso;

          if (!isDisp && !isPot && isStessoPlesso && classiCorrispondono(slotCorrente.classe, slot.classe)) {
              potentialSubstitutes.push({
                  id_cand: `${slotCorrente.docente}-SOST`,
                  docente: slotCorrente.docente,
                  ruoloCandidato: slotCorrente.ruolo,
                  motivazione: `Compresenza: è in ${slotCorrente.classe}`,
                  score: 100
              });
          }
          else if (isStessoPlesso && (isDisp || isPot)) {
              potentialSubstitutes.push({
                  id_cand: `${slotCorrente.docente}-DISP`,
                  docente: slotCorrente.docente,
                  ruoloCandidato: slotCorrente.ruolo,
                  motivazione: isDisp ? `A Disposizione` : `Potenziamento`,
                  score: 80
              });
          }
      });

      // === CALCOLO ORE DA RECUPERARE (dal motore unico verificato e deduplicato) ===
      const debitiOrari = {};
      getRecuperoOreReport().forEach(item => {
          debitiOrari[cleanStr(item.docente)] = item.daRendere;
      });

      // 2. RICERCA DOCENTI "LIBERI" E "RECUPERO" - ORE CONTIGUE
      const targetIndex = FASCIE_ORARIE_STANDARD.findIndex(f => f.orario === slot.ora);
      const adjacentHours = [];
      if (targetIndex > 0) adjacentHours.push(FASCIE_ORARIE_STANDARD[targetIndex - 1].orario);
      if (targetIndex < FASCIE_ORARIE_STANDARD.length - 1) adjacentHours.push(FASCIE_ORARIE_STANDARD[targetIndex + 1].orario);

      const tuttiDocentiOggi = new Set(orariDelGiorno.map(s => s.docente));
      tuttiDocentiOggi.forEach(doc => {
          if (!docentiImpegnati.has(cleanStr(doc))) {
              const isAssenteInQuestaOra = activeAbsences.some(at => {
                  if (!docentiCorrispondono(doc, at.nome)) return false;
                  if (at.tipo === 'INTERA') return true;
                  return at.ore.includes(slot.ora);
              });

              if (!isAssenteInQuestaOra) {
                  const slotDelDocenteOggi = orariDelGiorno.filter(s => docentiCorrispondono(s.docente, doc));
                  const haOraAdiacente = slotDelDocenteOggi.some(s => adjacentHours.includes(s.ora) && s.plesso === slot.plesso);
                  const ruolo = slotDelDocenteOggi.length > 0 ? slotDelDocenteOggi[0].ruolo : 'CURRICULARE';
                  
                  const oreDaRecuperare = debitiOrari[cleanStr(doc)] || 0;
                  
                  if (oreDaRecuperare > 0 && slotDelDocenteOggi.some(s => s.plesso === slot.plesso)) {
                      potentialSubstitutes.push({
                          id_cand: `${doc}-RECUPERO`,
                          docente: doc,
                          ruoloCandidato: ruolo,
                          motivazione: `Recupero Ore (${oreDaRecuperare}h da rendere)`,
                          score: 90
                      });
                  } else if (haOraAdiacente) {
                      potentialSubstitutes.push({
                          id_cand: `${doc}-LIBERO`,
                          docente: doc,
                          ruoloCandidato: ruolo,
                          motivazione: `Libero (Ora contigua)`,
                          score: 50
                      });
                  }
              }
          }
      });

      // 3. AGGIUNTA OPZIONI DI EMERGENZA (Variazioni di orario)
      potentialSubstitutes.push({
          id_cand: `VAR-USCITA`,
          docente: 'USCITA ANTICIPATA',
          ruoloCandidato: 'VARIAZIONE',
          motivazione: `Avvisare le famiglie`,
          score: 0
      });
      potentialSubstitutes.push({
          id_cand: `VAR-INGRESSO`,
          docente: 'INGRESSO POSTICIPATO',
          ruoloCandidato: 'VARIAZIONE',
          motivazione: `Avvisare le famiglie`,
          score: 0
      });

      const uniqueCandsMap = new Map();
      potentialSubstitutes.forEach(item => {
          if (!uniqueCandsMap.has(item.id_cand) || uniqueCandsMap.get(item.id_cand).score < item.score) {
              uniqueCandsMap.set(item.id_cand, item);
          }
      });
      setCandidates(Array.from(uniqueCandsMap.values()).sort((a, b) => b.score - a.score));

      // 4. RICERCA INCASTRI INTELLIGENTI (Zero Costi)
      const incastriPossibili = [];
      const orariClasse = orariDelGiorno.filter(s => s.plesso === slot.plesso && classiCorrispondono(s.classe, slot.classe) && s.ora !== slot.ora);
      
      orariClasse.forEach(oraSpostabile => {
          const doc = oraSpostabile.docente;
          const docLibero = !orariDelGiorno.some(s => docentiCorrispondono(s.docente, doc) && s.ora === slot.ora);
          const docAssente = activeAbsences.some(a => docentiCorrispondono(a.nome, doc) && (a.tipo === 'INTERA' || a.ore.includes(slot.ora)));
          const docGiaSostitutoOggi = substitutionsLog.some(log => log.dataISO === targetDateStr && docentiCorrispondono(log.docente_sostituto, doc) && log.ora === slot.ora);

          if (docLibero && !docAssente && !docGiaSostitutoOggi) {
              let bestCand = null;
              let bestScore = -1;

              orariDelGiorno.forEach(cand => {
                  if (docentiCorrispondono(cand.docente, doc)) return;
                  if (cand.ora !== oraSpostabile.ora) return;
                  if (substitutionsLog.some(log => log.dataISO === targetDateStr && docentiCorrispondono(log.docente_sostituto, cand.docente) && log.ora === oraSpostabile.ora)) return;

                  const candAssente = activeAbsences.some(a => docentiCorrispondono(a.nome, cand.docente) && (a.tipo === 'INTERA' || a.ore.includes(oraSpostabile.ora)));
                  if (candAssente) return;

                  const isDisp = cand.tipologia === 'A DISPOSIZIONE' || cand.classe.includes('DISP');
                  const isPot = cand.tipologia === 'POTENZIAMENTO' || cand.classe.includes('POT');
                  const isStessoPlesso = cand.plesso === slot.plesso;

                  if (isStessoPlesso && (isDisp || isPot)) {
                      const s = isDisp ? 85 : 80;
                      if (s > bestScore) { bestScore = s; bestCand = { ...cand, m: isDisp ? 'A Disposizione' : 'Potenziamento' }; }
                  } else if (isStessoPlesso && classiCorrispondono(cand.classe, slot.classe)) {
                      if (100 > bestScore) { bestScore = 100; bestCand = { ...cand, m: 'Compresenza' }; }
                  }
              });

              if (bestScore < 90) {
                  const liberi = new Set(orariDelGiorno.map(s => cleanStr(s.docente)));
                  orariDelGiorno.filter(s => s.ora === oraSpostabile.ora).forEach(s => liberi.delete(cleanStr(s.docente)));
                  activeAbsences.forEach(a => { if (a.tipo === 'INTERA' || a.ore.includes(oraSpostabile.ora)) liberi.delete(cleanStr(a.nome)); });
                  substitutionsLog.filter(log => log.dataISO === targetDateStr && log.ora === oraSpostabile.ora).forEach(log => liberi.delete(cleanStr(log.docente_sostituto)));
                  
                  liberi.forEach(lCand => {
                      if ((debitiOrari[lCand] || 0) > 0 && orariDelGiorno.some(s => docentiCorrispondono(s.docente, lCand) && s.plesso === slot.plesso)) {
                          if (90 > bestScore) {
                              bestScore = 90;
                              bestCand = { docente: lCand, m: `Recupero Ore (${debitiOrari[lCand]}h)` };
                          }
                      }
                  });
              }

              if (bestCand) {
                  incastriPossibili.push({
                      docSpostato: doc,
                      daOra: oraSpostabile.ora,
                      adOra: slot.ora,
                      copertura: bestCand.docente,
                      motivazioneCopertura: bestCand.m
                  });
              }
          }
      });
      setIncastri(incastriPossibili);
  };

  const assignSubstitute = async (candidato) => {
      let modalitaBreve = "A Pagamento"; 
      
      if (candidato.score === 100) {
          modalitaBreve = candidato.ruoloCandidato === 'SOSTEGNO' ? "Compresenza (Sostegno)" : "Compresenza";
      } else if (candidato.score === 90) {
          modalitaBreve = "Recupero";
      } else if (candidato.score === 80) {
          if (candidato.motivazione.toUpperCase().includes('POTENZIAMENTO')) modalitaBreve = "Potenziamento";
          else modalitaBreve = "A Disposizione";
      } else if (candidato.score === 50 && candidato.ruoloCandidato === 'SOSTEGNO') {
          modalitaBreve = "A Pagamento (Sostegno)";
      } else if (candidato.score === 0) {
          modalitaBreve = "Variazione Orario"; 
      }

      const newLog = {
          id: crypto.randomUUID(),
          originalSlotId: activeSlotSearch.id,
          giorno: targetDay,
          dataISO: targetDateStr,
          ora: activeSlotSearch.ora,
          classe: activeSlotSearch.classe,
          docente_assente: activeSlotSearch.docente,
          docente_sostituto: candidato.docente,
          modalita: modalitaBreve,
          responsabile_firma: userRole.nome,
          plesso: activeSlotSearch.plesso,
          isDraft: true
      };

      const updatedLogs = [newLog, ...substitutionsLog];
      setSubstitutionsLog(updatedLogs);
      setHistoricalLogs(updatedLogs);
      await saveHistoricalLogsToCloud(updatedLogs);
      setActiveSlotSearch(null);
      setHoveredTeacher(null);
      setHoveredClass(null);
  };

  const assignManualSubstitute = async () => {
      if (!manualSubInput.trim()) return;
      const cleanName = cleanStr(manualSubInput);

      let modalitaFinale = manualSubMode;
      if (manualSubMode === 'A Pagamento') {
          const isSoloSostegno = scheduleDB.some(s => docentiCorrispondono(s.docente, cleanName) && s.ruolo === 'SOSTEGNO') &&
                                 !scheduleDB.some(s => docentiCorrispondono(s.docente, cleanName) && s.ruolo === 'CURRICULARE');
          modalitaFinale = isSoloSostegno ? "A Pagamento (Sostegno)" : "A Pagamento";
      }
      
      const newLog = {
          id: crypto.randomUUID(),
          originalSlotId: activeSlotSearch.id,
          giorno: targetDay,
          dataISO: targetDateStr,
          ora: activeSlotSearch.ora,
          classe: activeSlotSearch.classe,
          docente_assente: activeSlotSearch.docente,
          docente_sostituto: cleanName,
          modalita: modalitaFinale, 
          responsabile_firma: userRole.nome,
          plesso: activeSlotSearch.plesso,
          isDraft: true
      };

      const updatedLogs = [newLog, ...substitutionsLog];
      setSubstitutionsLog(updatedLogs);
      setHistoricalLogs(updatedLogs);
      await saveHistoricalLogsToCloud(updatedLogs);
      setActiveSlotSearch(null);
      setManualSubInput('');
      setActiveDropdown(null);
      setHoveredTeacher(null);
      setHoveredClass(null);
  };

  const assignIncastro = async (incastro) => {
      const log1 = {
          id: crypto.randomUUID(),
          originalSlotId: activeSlotSearch.id,
          giorno: targetDay, dataISO: targetDateStr,
          ora: activeSlotSearch.ora,
          classe: activeSlotSearch.classe,
          docente_assente: activeSlotSearch.docente,
          docente_sostituto: incastro.docSpostato,
          modalita: `Variazione (dalla ${incastro.daOra})`,
          responsabile_firma: userRole.nome,
          plesso: activeSlotSearch.plesso,
          isDraft: true
      };

      const log2 = {
          id: crypto.randomUUID(),
          originalSlotId: "INC-" + crypto.randomUUID(),
          giorno: targetDay, dataISO: targetDateStr,
          ora: incastro.daOra,
          classe: activeSlotSearch.classe,
          docente_assente: incastro.docSpostato, 
          docente_sostituto: incastro.copertura,
          modalita: incastro.motivazioneCopertura.includes('Recupero') ? 'Recupero' : incastro.motivazioneCopertura,
          responsabile_firma: userRole.nome,
          plesso: activeSlotSearch.plesso,
          isDraft: true
      };

      const updatedLogs = [log1, log2, ...substitutionsLog];
      setSubstitutionsLog(updatedLogs);
      setHistoricalLogs(updatedLogs);
      await saveHistoricalLogsToCloud(updatedLogs);
      setActiveSlotSearch(null);
      setIncastri([]);
      setHoveredTeacher(null);
      setHoveredClass(null);
  };

  const pendingDrafts = filteredSubstitutionsLog.some(log => log.isDraft && log.dataISO === targetDateStr);
  
  const confermaSostituzioni = async () => {
    const confirmedLogs = substitutionsLog.map(l => {
      if (l.dataISO === targetDateStr && l.isDraft) {
        if (userRole?.type === 'VICEPRESIDENZA' || userRole?.plesso === 'TUTTI' || l.plesso === userRole?.plesso) {
            return { ...l, isDraft: false };
        }
      }
      return l;
    });
    setSubstitutionsLog(confirmedLogs); setHistoricalLogs(confirmedLogs);
    await saveHistoricalLogsToCloud(confirmedLogs);
    alert("✅ Sostituzioni confermate e salvate in archivio!");
  };

  const removeLog = async (id) => {
    const updated = substitutionsLog.filter(l => l.id !== id);
    setSubstitutionsLog(updated); setHistoricalLogs(updated);
    await saveHistoricalLogsToCloud(updated);
  };

  // === COMUNICAZIONI (WHATSAPP / EMAIL) ===
  const inviaNotificaVirtual = (log, metodo) => {
    const testoMessaggio = `*Sostituzione - IPSSAT Chinnici*\n\nGentile Prof. ${log.docente_sostituto},\nGiorno: ${log.giorno} (${log.dataISO})\nOra: ${log.ora}\nClasse: ${log.classe} (Plesso: ${log.plesso})\nSostituisce: ${log.docente_assente}\nModalità: ${log.modalita}\n\nFirma: ${log.responsabile_firma}`;
    const contatti = contactsDB[log.docente_sostituto] || {};
    
    let telefono = contatti.telefono ? String(contatti.telefono).replace(/\D/g, '') : ''; 
    const email = contatti.email || '';

    if (metodo === 'wa') {
        if (telefono) {
           if (telefono.startsWith('0039')) telefono = telefono.substring(2);
           if (!telefono.startsWith('39')) telefono = '39' + telefono;
           
           window.open(`https://wa.me/${telefono}?text=${encodeURIComponent(testoMessaggio)}`, '_blank');
        } else {
           window.open(`https://wa.me/?text=${encodeURIComponent(testoMessaggio)}`, '_blank');
        }
    } else if (metodo === 'mail') {
        window.location.href = `mailto:${email}?subject=${encodeURIComponent(`Sostituzione: ${log.giorno} - ${log.ora}`)}&body=${encodeURIComponent(testoMessaggio)}`;
    } else if (metodo === 'copy') {
        navigator.clipboard.writeText(testoMessaggio).then(() => alert("Testo copiato!"));
    }
  };

  // === LOGICA ASSEMBLEE CON CALCOLO MATEMATICO ORE/MINUTI ===
  const currentAssembly = assembliesDB.find(a => a.dataISO === assemblyDateStr) || { startTime: '08:00', endTime: '11:00', docenti: [] };
  const assemblyStartTime = currentAssembly.startTime || '08:00';
  const assemblyEndTime = currentAssembly.endTime || '11:00';
  const assemblyTeachersList = currentAssembly.docenti || []; 

  const updateAssembly = (dataISO, startT, endT, docenti) => {
    const otherAssemblies = assembliesDB.filter(a => a.dataISO !== dataISO);
    syncAssemblies([...otherAssemblies, { dataISO, startTime: startT, endTime: endT, docenti }]);
  };

  const addAssemblyTeacher = () => {
    if(!assemblyTeacherInput) return;
    const cleanName = cleanStr(assemblyTeacherInput);
    const activeDb = getFilteredScheduleDB();
    
    const docenteEsisteEsatto = activeDb.some(s => docentiCorrispondono(s.docente, cleanName));
    if (!docenteEsisteEsatto) {
        const possibili = getTeacherSuggestions(cleanName);
        if (possibili.length > 0) {
            alert(`Seleziona il nominativo esatto dall'elenco suggerito (${possibili.slice(0, 5).join(', ')}).`);
        } else if (userRole?.type !== 'VICEPRESIDENZA' && userRole?.plesso !== 'TUTTI' && userRole?.type !== 'GUEST') {
            alert(`Operazione negata. Il docente ${cleanName} non ha ore nel plesso di ${userRole?.plesso}.`);
        } else {
            alert(`Il docente ${cleanName} non risulta presente nel database orari.`);
        }
        return;
    }

    const newDocenti = assemblyTeachersList.some(t => docentiCorrispondono(t, cleanName))
        ? assemblyTeachersList
        : [...assemblyTeachersList, cleanName];
    updateAssembly(assemblyDateStr, assemblyStartTime, assemblyEndTime, newDocenti);
    setAssemblyTeacherInput('');
    setActiveDropdown(null);
  };

  const getAssemblyImpact = () => {
    const todaySlots = getFilteredScheduleDB().filter(s => s.giorno === assemblyDay);
    
    const aStartMins = timeToMins(assemblyStartTime);
    let aEndMins = timeToMins(assemblyEndTime);
    if (assemblyEndTime === '14:00') aEndMins = 860; 

    const estraiAnima = (testo) => {
        let pulito = testo.toUpperCase().replace(/[\s\.\-_]/g, '').replace(/SOSTEGNO|SOST/g, '');
        let match = pulito.match(/^(\d+[A-Z]+)/);
        return match ? match[1] : pulito;
    };

    const gruppiClasse = {};
    
    todaySlots.forEach(slot => {
        if (slot.tipologia === 'A DISPOSIZIONE' || slot.tipologia === 'POTENZIAMENTO') return;
        const classeBase = `${slot.plesso}__${estraiAnima(slot.classe)}`;
        if (!gruppiClasse[classeBase]) {
            gruppiClasse[classeBase] = { 
                classeOriginale: slot.classe, 
                plesso: slot.plesso, 
                allSlots: [],
                docentiAderenti: new Set(),
                coperture: {}
            };
        }
        gruppiClasse[classeBase].allSlots.push(slot);
    });

    const reportFinale = [];

    Object.values(gruppiClasse).forEach(gruppo => {
        const classSlots = gruppo.allSlots;
        let classStartOfDay = 1440;
        let classEndOfDay = 0;
        
        const uncoveredIntervals = [];

        classSlots.forEach(slot => {
            const [sStartStr, sEndStr] = slot.ora.split('-');
            const sStart = timeToMins(sStartStr);
            const sEnd = timeToMins(sEndStr);
            
            if (sStart < classStartOfDay) classStartOfDay = sStart;
            if (sEnd > classEndOfDay) classEndOfDay = sEnd;
            
            const teacherAderisce = assemblyTeachersList.some(t => docentiCorrispondono(slot.docente, t));
            const isOverlapping = teacherAderisce && sStart < aEndMins && sEnd > aStartMins;
            
            if (isOverlapping) {
                gruppo.docentiAderenti.add(slot.docente);
                
                const coTeachers = classSlots.filter(c => 
                    c.id !== slot.id && 
                    c.ora === slot.ora && 
                    !assemblyTeachersList.some(t => docentiCorrispondono(c.docente, t))
                );
                
                if (coTeachers.length > 0) {
                    if (!gruppo.coperture[slot.ora]) gruppo.coperture[slot.ora] = [];
                    gruppo.coperture[slot.ora].push(coTeachers.map(c => c.docente).join(', '));
                } else {
                    uncoveredIntervals.push({
                        start: Math.max(sStart, aStartMins),
                        end: Math.min(sEnd, aEndMins)
                    });
                }
            }
        });

        if (gruppo.docentiAderenti.size === 0) return;

        uncoveredIntervals.sort((a,b) => a.start - b.start);
        let merged = [];
        for (let inter of uncoveredIntervals) {
            if (merged.length === 0) {
                merged.push({...inter});
            } else {
                let last = merged[merged.length-1];
                if (inter.start <= last.end) {
                    last.end = Math.max(last.end, inter.end);
                } else {
                    merged.push({...inter});
                }
            }
        }

        let status = '';
        let note = '';
        
        if (merged.length === 0) {
            status = 'REGOLARE';
            const copertureTesto = Object.entries(gruppo.coperture).map(([ora, docenti]) => `${ora} coperta da ${docenti[0]}`).join('; ');
            note = `Orario regolare. Rimane a scuola. ${copertureTesto ? '(' + copertureTesto + ')' : ''}`;
        } else {
            let ingresso = null;
            let uscita = null;
            
            let firstBlock = merged.find(b => b.start <= classStartOfDay);
            if (firstBlock) ingresso = firstBlock.end;
            
            let lastBlock = merged.find(b => b.end >= classEndOfDay);
            if (lastBlock) uscita = lastBlock.start;

            if (ingresso >= classEndOfDay) {
                status = 'SOSPENSIONE LEZIONI';
                note = 'L\'intera giornata è coperta da assemblea. Sospensione lezioni (Avviso Famiglie)';
            } else if (ingresso && uscita && ingresso > classStartOfDay && uscita < classEndOfDay) {
                status = 'INGRESSO E USCITA';
                note = `Ingresso posticipato ore ${minsToTime(ingresso)}, Uscita anticipata ore ${minsToTime(uscita)} (Avviso Famiglie)`;
            } else if (ingresso && ingresso > classStartOfDay) {
                status = 'INGRESSO POSTICIPATO';
                note = `Ingresso posticipato alle ore ${minsToTime(ingresso)} (Avviso Famiglie)`;
            } else if (uscita && uscita < classEndOfDay) {
                status = 'USCITA ANTICIPATA';
                note = `Uscita anticipata alle ore ${minsToTime(uscita)} (Avviso Famiglie)`;
            } else {
                status = 'BUCO ORARIO';
                note = `Ore scoperte centrali: ${merged.map(b => `${minsToTime(b.start)}-${minsToTime(b.end)}`).join(', ')}`;
            }
        }
        
        reportFinale.push({ 
            classe: gruppo.classeOriginale, 
            plesso: gruppo.plesso, 
            ora: merged.map(b => `${minsToTime(b.start)}-${minsToTime(b.end)}`).join(', '),
            docente: Array.from(gruppo.docentiAderenti).join(', '), 
            status, 
            note 
        });
    });
    
    return reportFinale.sort((a,b) => a.classe.localeCompare(b.classe));
  };

  // === LOGICA DATABASE E STORICO (VICEPRESIDENZA) ===
  const svuotaArchivioStorico = async () => {
    if(window.confirm("ATTENZIONE: Sei sicuro di voler svuotare interamente l'archivio storico?")) {
        await saveHistoricalLogsToCloud([]); setHistoricalLogs([]); setSubstitutionsLog([]); syncAbsences([]); syncAssemblies([]);
    }
  };

  const svuotaDatabaseAssoluto = async () => {
    setIsSyncing(true);
    setDbMessage("Eliminazione in corso...");
    try {
      let batch = writeBatch(db);
      for (let i = 0; i < 20; i++) batch.delete(doc(db, 'artifacts', appId, 'public', 'data', 'orari', `plessi_chunk_${i}`));
      batch.delete(doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'plessi_master'));
      await batch.commit();
      setScheduleDB([]); setDbMessage("Database svuotato interamente.");
    } catch(e) { setDbMessage("Errore: " + e.message); } finally { setIsSyncing(false); }
  };

  const svuotaDatabaseParziale = async (ruoloDaEliminare) => {
    if(window.confirm(`ATTENZIONE: Sei sicuro di voler eliminare SOLO l'orario dei docenti di ${ruoloDaEliminare}? Gli altri orari verranno mantenuti.`)) {
        setIsSyncing(true);
        setDbMessage(`Eliminazione orario ${ruoloDaEliminare}...`);
        try {
            const nuovoDb = scheduleDB.filter(item => item.ruolo !== ruoloDaEliminare);
            await saveDatabaseToCloud(nuovoDb);
            setDbMessage(`Orario ${ruoloDaEliminare} eliminato.`);
        } catch(e) { 
            setDbMessage("Errore: " + e.message); 
        } finally { 
            setIsSyncing(false); 
        }
    }
  };

  const saveDatabaseToCloud = async (newScheduleArray) => {
    setIsSyncing(true); setDbMessage("Salvataggio...");
    try {
      let batch = writeBatch(db);
      for (let i = 0; i < 20; i++) batch.delete(doc(db, 'artifacts', appId, 'public', 'data', 'orari', `plessi_chunk_${i}`));
      const CHUNK_SIZE = 800; const chunks = Math.ceil(newScheduleArray.length / CHUNK_SIZE);
      for (let i = 0; i < chunks; i++) {
          const chunkData = newScheduleArray.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          batch.set(doc(db, 'artifacts', appId, 'public', 'data', 'orari', `plessi_chunk_${i}`), { data: JSON.stringify(chunkData) });
      }
      batch.set(doc(db, 'artifacts', appId, 'public', 'data', 'orari', 'plessi_master'), { chunks: chunks, updatedAt: new Date().toISOString() });
      await batch.commit();
      setScheduleDB(newScheduleArray); setDbMessage(`Salvato! (${newScheduleArray.length} record totali)`);
    } catch (error) { setDbMessage("Errore critico: " + error.message); } finally { setIsSyncing(false); }
  };

  const handleFileUpload = (event, ruolo) => {
    const file = event.target.files[0];
    if (!file) return;
    setDbMessage(`Lettura CSV ${ruolo}...`);
    Papa.parse(file, {
      skipEmptyLines: true,
      complete: (results) => {
        try {
            const extractedSlots = processParsedGrid(results.data, ruolo);
            if (extractedSlots.length === 0) {
                alert("Attenzione: Il file CSV non contiene orari validi o il formato è errato.");
                setDbMessage("Nessun orario estratto.");
                return;
            }
            
            const dbSenzaRuoloVecchio = scheduleDB.filter(s => s.ruolo !== ruolo);
            const newCombinedDb = [...dbSenzaRuoloVecchio, ...extractedSlots];
            saveDatabaseToCloud(newCombinedDb);

        } catch (err) {
            alert("Errore durante l'elaborazione del CSV: " + err.message);
        } finally {
            event.target.value = null; 
        }
      }
    });
  };

  const processParsedGrid = (rows, ruolo) => {
    if (rows.length < 2) throw new Error("File CSV troppo corto o vuoto.");
    let maxCols = 0;
    rows.forEach(r => { if (r.length > maxCols) maxCols = r.length; });

    let intestazioneGiorni = [];
    let intestazioneOre = [];
    
    for(let i = 0; i < Math.min(5, rows.length); i++) {
        const rowText = rows[i].join(' ').toUpperCase();
        if(rowText.includes('LUN') || rowText.includes('MAR')) {
            intestazioneGiorni = rows[i];
            intestazioneOre = rows[i+1] || []; 
            break;
        }
    }

    const columnMapping = {};
    let lastKnownDay = "LUNEDI";
    for (let j = 1; j < maxCols; j++) {
        let dayStr = (intestazioneGiorni[j] || '').toUpperCase();
        if (dayStr) {
            if (dayStr.includes('LUN')) lastKnownDay = 'LUNEDI';
            else if (dayStr.includes('MAR')) lastKnownDay = 'MARTEDI';
            else if (dayStr.includes('MER')) lastKnownDay = 'MERCOLEDI';
            else if (dayStr.includes('GIO')) lastKnownDay = 'GIOVEDI';
            else if (dayStr.includes('VEN')) lastKnownDay = 'VENERDI';
            else if (dayStr.includes('SAB')) lastKnownDay = 'SABATO';
        }
        let hourStr = (intestazioneOre[j] || '').trim();
        let fullHeaderStr = dayStr + " " + hourStr;
        let matchedFascia = `Colonna ${j}`;
        
        if (fullHeaderStr.includes('8.00') || fullHeaderStr.includes('8:00') || fullHeaderStr.includes('1°') || fullHeaderStr.includes('1.00')) matchedFascia = '08:00-08:50';
        else if (fullHeaderStr.includes('8.50') || fullHeaderStr.includes('8:50') || fullHeaderStr.includes('2°') || fullHeaderStr.includes('2.00')) matchedFascia = '08:50-09:40';
        else if (fullHeaderStr.includes('9.40') || fullHeaderStr.includes('9:40') || fullHeaderStr.includes('3°') || fullHeaderStr.includes('3.00')) matchedFascia = '09:40-10:40';
        else if (fullHeaderStr.includes('10.40') || fullHeaderStr.includes('10:40') || fullHeaderStr.includes('4°') || fullHeaderStr.includes('4.00')) matchedFascia = '10:40-11:40';
        else if (fullHeaderStr.includes('11.40') || fullHeaderStr.includes('11:40') || fullHeaderStr.includes('5°') || fullHeaderStr.includes('5.00')) matchedFascia = '11:40-12:40';
        else if (fullHeaderStr.includes('12.40') || fullHeaderStr.includes('12:40') || fullHeaderStr.includes('6°') || fullHeaderStr.includes('6.00')) matchedFascia = '12:40-13:30';
        else if (fullHeaderStr.includes('13.30') || fullHeaderStr.includes('13:30') || fullHeaderStr.includes('7°') || fullHeaderStr.includes('7.00')) matchedFascia = '13:30-14:20';
        
        columnMapping[j] = { giorno: lastKnownDay, ora: matchedFascia };
    }

    const flatList = [];
    let startRow = 2; 
    for(let i=0; i<rows.length; i++) {
        if(rows[i] === intestazioneOre) { startRow = i + 1; break; }
    }

    for (let i = startRow; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length <= 0) continue;

      let nomeEstratto = String(row[0] || '').trim();
      if (/^\d+$/.test(nomeEstratto) && row.length > 1) {
          nomeEstratto = String(row[1] || '').trim();
      }

      const docente = nomeEstratto ? cleanStr(nomeEstratto) : ''; 
      if (!docente || docente.includes('DOCENTE') || docente.includes('NOME') || /^\d+$/.test(docente)) continue;

      for (let j = 1; j < row.length; j++) {
        const cellContent = row[j] ? String(row[j]).trim() : '';
        if (cellContent !== '') {
          const mapping = columnMapping[j] || { giorno: lastKnownDay, ora: `Col-${j}` };
          const classeFormattata = cellContent.toUpperCase();
          
          let tipologiaCalc = 'LEZIONE';
          if (classeFormattata.includes('DISP') || classeFormattata === 'D') tipologiaCalc = 'A DISPOSIZIONE';
          else if (classeFormattata.includes('POT') || classeFormattata === 'P') tipologiaCalc = 'POTENZIAMENTO';
          
          let plessoCalc = determinaPlessoDaClasse(classeFormattata); 
          
          flatList.push({
            id: crypto.randomUUID(), docente: docente, giorno: cleanStr(mapping.giorno), ora: mapping.ora,
            classe: classeFormattata, ruolo: ruolo, tipologia: tipologiaCalc, plesso: plessoCalc
          });
        }
      }
    }

    flatList.forEach(slot => {
        if (slot.plesso === null) {
            const oreStessoGiorno = flatList.filter(s => 
                docentiCorrispondono(s.docente, slot.docente) && 
                s.giorno === slot.giorno && 
                s.id !== slot.id && 
                s.plesso !== null
            );
            
            if (oreStessoGiorno.length > 0) {
                slot.plesso = oreStessoGiorno[0].plesso;
            } else {
                const oreQualsiasiGiorno = flatList.filter(s => docentiCorrispondono(s.docente, slot.docente) && s.plesso !== null);
                slot.plesso = oreQualsiasiGiorno.length > 0 ? oreQualsiasiGiorno[0].plesso : "NICOLOSI";
            }
        }
    });

    return flatList;
  };

  const startEditingClass = (row) => {
      setHoveredClass(null);
      setEditingRow(row.id);
      setEditValue(row.classe);
  };

  const saveEditedClass = (id) => {
      const updatedDb = scheduleDB.map(item => {
          if(item.id === id) {
              const newClass = editValue.toUpperCase();
              let tipologiaCalc = 'LEZIONE';
              if (newClass.includes('DISP') || newClass === 'D') tipologiaCalc = 'A DISPOSIZIONE';
              else if (newClass.includes('POT') || newClass === 'P') tipologiaCalc = 'POTENZIAMENTO';

              let plessoCalc = determinaPlessoDaClasse(newClass);
              if(!plessoCalc) {
                  const oreQualsiasiGiorno = scheduleDB.filter(s => docentiCorrispondono(s.docente, item.docente) && s.plesso !== null && s.id !== id);
                  plessoCalc = oreQualsiasiGiorno.length > 0 ? oreQualsiasiGiorno[0].plesso : item.plesso; 
              }
              
              return { ...item, classe: newClass, plesso: plessoCalc || "NICOLOSI", tipologia: tipologiaCalc };
          }
          return item;
      });
      saveDatabaseToCloud(updatedDb);
      setEditingRow(null);
  };

  const activeDbForTable = getFilteredScheduleDB();
  const filteredDbRows = activeDbForTable.filter(row => {
      const matchesRuolo = row.ruolo === dbRuoloTab;
      const matchesSearch = row.docente.includes(dbSearchTerm) || row.classe.includes(dbSearchTerm);
      return matchesRuolo && matchesSearch;
  });

  const totalPages = Math.ceil(filteredDbRows.length / itemsPerPage) || 1;
  const paginatedDbRows = filteredDbRows.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  return (
    <div className="min-h-screen bg-[#f8f9fa] font-sans text-gray-800 print:bg-white relative">
      {renderTeacherTooltip()}
      {renderClassTooltip()}
      
      {/* HEADER ISTITUZIONALE E NAVIGAZIONE */}
      <header className="bg-white px-6 py-4 flex justify-between items-center shadow-sm border-b border-gray-200 print:hidden">
        <div className="flex items-center space-x-4">
          <img src={logoApp} alt="Logo App" className="w-12 h-12 rounded-lg shadow-sm object-cover" />
          <div>
            <h1 className="text-2xl font-bold">Scuola<span className="text-teal-500">Manager</span> Pro</h1>
            <p className="text-teal-400 text-xs font-bold tracking-widest uppercase mt-0.5">GESTIONE {userRole?.plesso}</p>
          </div>
        </div>
        <div className="text-right flex flex-col items-end">
          <h2 className="font-bold text-[#1a365d] tracking-wide">I.P.S.S.A.T. ROCCO CHINNICI</h2>
          <div className="flex items-center border border-gray-200 rounded-md overflow-hidden bg-white shadow-sm mt-2">
            <span className="px-4 py-1.5 text-sm font-medium text-gray-700">Utente: <strong>{userRole?.nome}</strong></span>
            <button onClick={logout} className="bg-gray-100 hover:bg-red-50 hover:text-red-600 text-gray-600 px-4 py-1.5 text-sm font-bold border-l border-gray-200 transition-colors">ESCI</button>
          </div>
        </div>
      </header>

      <nav className="bg-white border-b border-gray-200 px-6 print:hidden overflow-x-auto">
        <div className="flex space-x-6 min-w-max">
          <button onClick={() => { setActiveTab('DASHBOARD'); setHoveredTeacher(null); setHoveredClass(null); setActiveDropdown(null); }} className={`py-3 px-2 font-bold text-sm border-b-4 transition-colors ${activeTab === 'DASHBOARD' ? 'border-teal-400 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Sostituzioni</button>
          <button onClick={() => { setActiveTab('ASSEMBLEE'); setHoveredTeacher(null); setHoveredClass(null); setActiveDropdown(null); }} className={`py-3 px-2 font-bold text-sm border-b-4 transition-colors ${activeTab === 'ASSEMBLEE' ? 'border-teal-400 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Gestione Assemblee</button>
          <button onClick={() => { setActiveTab('STORICO'); setHoveredTeacher(null); setHoveredClass(null); setActiveDropdown(null); }} className={`py-3 px-2 font-bold text-sm border-b-4 transition-colors ${activeTab === 'STORICO' ? 'border-teal-400 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Archivio Storico</button>
          <button onClick={() => { setActiveTab('RECUPERO'); setHoveredTeacher(null); setHoveredClass(null); setActiveDropdown(null); }} className={`py-3 px-2 font-bold text-sm border-b-4 transition-colors ${activeTab === 'RECUPERO' ? 'border-teal-400 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
            Recupero Ore
            {filteredRecuperoOreReport.filter(r => r.daRendere > 0).length > 0 && (
              <span className="ml-1.5 bg-orange-100 text-orange-700 text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                {filteredRecuperoOreReport.filter(r => r.daRendere > 0).length}
              </span>
            )}
          </button>
          <button onClick={() => { setActiveTab('RENDICONTAZIONE'); setHoveredTeacher(null); setHoveredClass(null); setActiveDropdown(null); }} className={`py-3 px-2 font-bold text-sm border-b-4 transition-colors ${activeTab === 'RENDICONTAZIONE' ? 'border-teal-400 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Rendiconto Pagamenti</button>
          {userRole?.type === 'VICEPRESIDENZA' && (
            <button onClick={() => { setActiveTab('DATABASE'); setHoveredTeacher(null); setHoveredClass(null); setActiveDropdown(null); }} className={`py-3 px-2 font-bold text-sm border-b-4 transition-colors ${activeTab === 'DATABASE' ? 'border-teal-400 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Database Orari</button>
          )}
        </div>
      </nav>

      <main className="p-6 max-w-[1400px] mx-auto print:p-0">
        
        {/* ================= TAB SOSTITUZIONI ================= */}
        {activeTab === 'DASHBOARD' && (
           <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              
              {/* CARD 1: ASSENZE E BUDGET*/}
              <div className="lg:col-span-1 h-fit print:hidden">
                 
                 {/* Widget Budget Countdown */}
                 {userRole?.plesso !== 'TUTTI' && userRole?.plesso !== 'NESSUNO' && (
                     <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-6 flex justify-between items-center border-l-4 border-l-teal-500">
                        <div>
                            <h3 className="text-md font-bold text-gray-800">Budget Ore a Pagamento</h3>
                            <p className="text-xs text-gray-500 mt-0.5">Disponibilità per il plesso corrente</p>
                        </div>
                        <div className="text-right">
                            <span className="text-2xl font-black text-gray-800">{getPlessoBudgetMax(userRole.plesso) - (budgetStats[userRole.plesso]?.usate || 0)}</span>
                            <span className="text-sm font-bold text-gray-500 ml-1">/ {getPlessoBudgetMax(userRole.plesso)}</span>
                        </div>
                     </div>
                 )}

                 <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
                     <h3 className="text-lg font-bold text-gray-800 border-b border-gray-100 pb-2 mb-4">1. Docenti Assenti</h3>
                     <input type="date" value={targetDateStr} onChange={(e) => { setTargetDateStr(e.target.value); setSelectedPartialHours([]); }} className="w-full p-2 border border-gray-300 rounded mb-4 focus:outline-none focus:border-teal-500" />
                     
                     <div className="bg-gray-50 p-3 rounded-lg border border-gray-200 mb-4">
                         <label className="block text-xs font-bold text-gray-600 mb-2 uppercase">Aggiungi Assenza (Cognome)</label>
                         
                         <div className="flex mb-3 relative">
                            <div className="flex-1 relative">
                                <input
                                  type="text"
                                  placeholder="ES. ROSSI"
                                  value={absentInput}
                                  onFocus={() => setActiveDropdown('absent')}
                                  onChange={(e) => { setAbsentInput(e.target.value); setActiveDropdown('absent'); }}
                                  onKeyDown={(e) => e.key === 'Enter' && addAbsentTeacher()}
                                  className="w-full p-2 border border-gray-300 rounded-l uppercase focus:outline-none focus:border-teal-500"
                                />
                                {activeDropdown === 'absent' && absentInput.length >= 2 && getTeacherSuggestions(absentInput).length > 0 && (
                                   <ul className="absolute z-50 w-full bg-white border border-gray-300 rounded shadow-lg max-h-40 overflow-y-auto top-full left-0 mt-1">
                                       {getTeacherSuggestions(absentInput).map(t => (
                                           <li
                                             key={t}
                                             onClick={() => { setAbsentInput(t); setActiveDropdown(null); handleMouseLeave(); }}
                                             onMouseMove={(e) => handleMouseMove(e, t)}
                                             onMouseLeave={handleMouseLeave}
                                             className="p-2 text-xs cursor-pointer hover:bg-teal-50 text-gray-700 font-bold uppercase border-b border-gray-100 last:border-0"
                                           >
                                             {t}
                                           </li>
                                       ))}
                                   </ul>
                                )}
                            </div>
                            <button onClick={addAbsentTeacher} className="bg-teal-500 text-white px-4 rounded-r font-bold hover:bg-teal-600">+</button>
                         </div>

                         <div className="flex bg-white border border-gray-300 rounded-md overflow-hidden mb-2">
                            <button onClick={() => { setAbsenceMode('INTERA'); setSelectedPartialHours([]); }} className={`flex-1 text-xs py-2 font-bold ${absenceMode === 'INTERA' ? 'bg-teal-500 text-white' : 'text-gray-500 hover:bg-gray-100'}`}>Tutto il giorno</button>
                            <button onClick={() => setAbsenceMode('PARZIALE')} className={`flex-1 text-xs py-2 font-bold ${absenceMode === 'PARZIALE' ? 'bg-teal-500 text-white' : 'text-gray-500 hover:bg-gray-100'}`}>Permesso</button>
                         </div>
                         {absenceMode === 'PARZIALE' && (
                            <div className="flex flex-wrap gap-1 mt-2">
                               {FASCIE_ORARIE_STANDARD.map(f => (
                                  <button key={f.orario} onClick={() => togglePartialHour(f.orario)} className={`px-2 py-1 text-xs font-bold rounded ${selectedPartialHours.includes(f.orario) ? 'bg-teal-500 text-white' : 'bg-white border border-gray-300 text-gray-600'}`}>{f.label}</button>
                               ))}
                            </div>
                         )}
                     </div>

                     {filteredActiveAbsences.map(t => (
                        <div key={t.id} className="flex justify-between items-center bg-white border-l-4 border-red-500 shadow-sm p-2 mb-2 rounded-r">
                           <div>
                              <span className="font-bold text-sm block text-gray-800 cursor-help border-b border-dashed border-gray-300 w-fit" onMouseMove={(e) => handleMouseMove(e, t.nome)} onMouseLeave={handleMouseLeave}>{t.nome}</span>
                              <span className="text-[10px] text-gray-500">
                                {t.tipo === 'INTERA'
                                  ? 'Tutto il giorno'
                                  : `Permesso Parziale (${(t.ore || []).map(formatOraLabel).join(', ')} — ${(t.ore || []).length}h)`}
                              </span>
                           </div>
                           <button onClick={() => syncAbsences(absentTeachers.filter(a => a.id !== t.id))} className="text-red-400 hover:text-red-600 font-bold px-2 text-lg">&times;</button>
                        </div>
                     ))}
                 </div>
              </div>

              {/* CARD 2: TABELLONE & RICERCA CANDIDATI */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 lg:col-span-2 print:hidden">
                 <h3 className="text-lg font-bold text-gray-800 mb-4 border-b border-gray-100 pb-2">2. Tabellone Ore Scoperte ({targetDay})</h3>
                 
                 {/* Modale Inline: Ricerca Candidati */}
                 {activeSlotSearch ? (
                    <div className="bg-teal-50 p-4 rounded-lg border border-teal-200 mb-4 animate-fadeIn">
                       <div className="flex justify-between items-start mb-3 border-b border-teal-100 pb-2">
                          <div>
                             <h4 className="font-bold text-teal-800">
                               Trova sostituto per: <span className="cursor-help border-b border-dashed border-teal-600" onMouseMove={(e) => handleMouseMove(e, activeSlotSearch.docente)} onMouseLeave={handleMouseLeave}>{activeSlotSearch.docente}</span>
                             </h4>
                             <p className="text-sm text-teal-600">
                               Ora: {activeSlotSearch.ora} | Classe: <strong className="cursor-help border-b border-dashed border-teal-500 pb-0.5" onMouseMove={(e) => handleClassMouseMove(e, activeSlotSearch.classe, activeSlotSearch.plesso)} onMouseLeave={handleClassMouseLeave}>{activeSlotSearch.classe}</strong>
                             </p>
                          </div>
                          <button onClick={() => { setActiveSlotSearch(null); handleMouseLeave(); handleClassMouseLeave(); }} className="text-teal-600 hover:text-teal-800 font-bold text-xl leading-none">&times;</button>
                       </div>

                       {/* INCASTRI INTELLIGENTI ZERO COSTI */}
                       {incastri.length > 0 && (
                          <div className="mb-4">
                              <h5 className="font-bold text-teal-800 text-xs uppercase mb-2">🧩 Incastri Intelligenti (Zero Costi)</h5>
                              <div className="bg-white rounded border border-teal-200 overflow-hidden shadow-sm">
                                 <table className="w-full text-sm text-left">
                                   <thead className="bg-teal-50 border-b border-teal-100">
                                      <tr>
                                          <th className="p-2 font-semibold text-teal-800">Sposta Docente</th>
                                          <th className="p-2 font-semibold text-teal-800">Copertura Nuova Ora</th>
                                          <th className="p-2 text-right font-semibold text-teal-800">Azione</th>
                                      </tr>
                                   </thead>
                                   <tbody className="divide-y divide-teal-50">
                                      {incastri.map((inc, idx) => (
                                         <tr key={idx} className="hover:bg-teal-50/50">
                                            <td className="p-2 text-xs">
                                               Sposta <strong className="cursor-help text-teal-700 border-b border-dashed border-teal-400 pb-0.5" onMouseMove={(e) => handleMouseMove(e, inc.docSpostato)} onMouseLeave={handleMouseLeave}>{inc.docSpostato}</strong><br/>
                                               dalla {inc.daOra} alla {inc.adOra}
                                            </td>
                                            <td className="p-2 text-xs text-gray-700">
                                               <strong className="cursor-help text-teal-700 border-b border-dashed border-teal-400 pb-0.5" onMouseMove={(e) => handleMouseMove(e, inc.copertura)} onMouseLeave={handleMouseLeave}>{inc.copertura}</strong> alla {inc.daOra}<br/>
                                               <span className="text-[10px] text-teal-600 font-bold uppercase tracking-wide">{inc.motivazioneCopertura}</span>
                                            </td>
                                            <td className="p-2 text-right">
                                               <button onClick={() => assignIncastro(inc)} className="bg-teal-600 hover:bg-teal-700 text-white px-3 py-1 text-xs font-bold rounded uppercase transition-colors">Esegui Incastro</button>
                                            </td>
                                         </tr>
                                      ))}
                                   </tbody>
                                 </table>
                              </div>
                          </div>
                       )}

                       {/* ASSEGNAZIONE MANUALE (Cambio Turno / Recupero / A Pagamento) */}
                       <div className="flex flex-col md:flex-row gap-2 mb-4 bg-white p-3 rounded border border-teal-100 shadow-sm mt-2">
                           <div className="flex-1 relative">
                               <input
                                 type="text"
                                 placeholder="Assegna manualmente (es. ROSSI)"
                                 value={manualSubInput}
                                 onFocus={() => setActiveDropdown('manual')}
                                 onChange={(e) => { setManualSubInput(e.target.value); setActiveDropdown('manual'); }}
                                 onKeyDown={(e) => e.key === 'Enter' && assignManualSubstitute()}
                                 className="w-full p-2 border border-gray-300 rounded text-sm uppercase focus:outline-none focus:border-teal-500"
                               />
                               {activeDropdown === 'manual' && manualSubInput.length >= 2 && getTeacherSuggestions(manualSubInput).length > 0 && (
                                  <ul className="absolute z-50 w-full bg-white border border-gray-300 rounded shadow-lg max-h-40 overflow-y-auto top-full left-0 mt-1">
                                      {getTeacherSuggestions(manualSubInput).map(t => (
                                          <li
                                            key={t}
                                            onClick={() => { setManualSubInput(t); setActiveDropdown(null); handleMouseLeave(); }}
                                            onMouseMove={(e) => handleMouseMove(e, t)}
                                            onMouseLeave={handleMouseLeave}
                                            className="p-2 text-xs cursor-pointer hover:bg-teal-50 text-gray-700 font-bold uppercase border-b border-gray-100 last:border-0"
                                          >
                                            {t}
                                          </li>
                                      ))}
                                  </ul>
                               )}
                           </div>
                           <select value={manualSubMode} onChange={(e) => setManualSubMode(e.target.value)} className="p-2 border border-gray-300 rounded text-sm focus:outline-none focus:border-teal-500 bg-white">
                               <option value="Cambio Turno">Cambio Turno</option>
                               <option value="Recupero">Recupero Ore</option>
                               <option value="A Pagamento">A Pagamento</option>
                           </select>
                           <button onClick={assignManualSubstitute} className="bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 font-bold text-sm rounded transition-colors">Assegna</button>
                       </div>

                       <div className="max-h-[300px] overflow-y-auto bg-white rounded border border-teal-100">
                          <table className="w-full text-sm text-left">
                             <thead className="bg-teal-100/50 sticky top-0">
                                <tr><th className="p-2 font-semibold">Candidato (Automatici)</th><th className="p-2 font-semibold">Motivazione</th><th className="p-2 text-right font-semibold">Sostituto</th></tr>
                             </thead>
                             <tbody>
                                {candidates.map((c, i) => (
                                   <tr key={i} className="border-b border-gray-50 hover:bg-gray-50">
                                      <td className="p-2 font-bold text-gray-800">
                                         <span className={c.ruoloCandidato !== 'VARIAZIONE' ? "cursor-help border-b border-dashed border-gray-400 pb-0.5 hover:text-teal-700" : ""} onMouseMove={(e) => handleMouseMove(e, c.docente)} onMouseLeave={handleMouseLeave}>{c.docente}</span>
                                         {c.ruoloCandidato === 'SOSTEGNO' && <span className="ml-1 text-[10px] text-purple-600 font-bold uppercase tracking-wide">({c.ruoloCandidato})</span>}
                                      </td>
                                      <td className="p-2 text-xs">
                                         <span className={`px-2 py-1 rounded font-bold uppercase tracking-wide ${c.score === 100 ? 'bg-green-100 text-green-800' : c.score === 90 ? 'bg-orange-100 text-orange-800' : c.score === 80 ? 'bg-cyan-100 text-cyan-800' : c.score === 0 ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-600'}`}>
                                            {c.motivazione}
                                         </span>
                                      </td>
                                      <td className="p-2 text-right">
                                         <button onClick={() => assignSubstitute(c)} className={`${c.score === 0 ? 'bg-red-500 hover:bg-red-600' : 'bg-green-500 hover:bg-green-600'} text-white px-3 py-1 text-xs font-bold rounded uppercase transition-colors`}>Assegna</button>
                                      </td>
                                   </tr>
                                ))}
                             </tbody>
                          </table>
                       </div>
                    </div>
                 ) : (
                    <div className="flex-1 overflow-auto">
                       {getUncoveredSlots().length === 0 ? (
                          <div className="h-full flex items-center justify-center border-2 border-dashed border-gray-200 rounded-lg bg-gray-50 min-h-[200px]">
                             <p className="text-gray-400 font-medium">Nessuna ora scoperta presente in tabella.</p>
                          </div>
                       ) : (
                          <table className="w-full text-sm text-left">
                             <thead className="bg-gray-100 border-b border-gray-200">
                                <tr>
                                   <th className="p-3 font-bold text-gray-600">Ora</th>
                                   <th className="p-3 font-bold text-gray-600">Assente</th>
                                   <th className="p-3 font-bold text-gray-600">Classe</th>
                                   <th className="p-3 text-right font-bold text-gray-600">Sostituto</th>
                                </tr>
                             </thead>
                             <tbody className="divide-y divide-gray-100">
                                {getUncoveredSlots().sort((a,b) => a.ora.localeCompare(b.ora)).map(slot => {
                                   const log = substitutionsLog.find(l => l.originalSlotId === slot.id && l.dataISO === targetDateStr);
                                   return (
                                      <tr key={slot.id} className="hover:bg-gray-50">
                                         <td className="p-3 font-semibold text-gray-700">{slot.ora}</td>
                                         <td className="p-3 font-bold text-red-500">
                                            <span className="cursor-help border-b border-dashed border-red-300 pb-0.5" onMouseMove={(e) => handleMouseMove(e, slot.docente)} onMouseLeave={handleMouseLeave}>{slot.docente}</span>
                                         </td>
                                         <td className="p-3 font-bold text-gray-800">
                                            <span className="cursor-help border-b border-dashed border-gray-400 pb-0.5 hover:text-[#1a365d]" onMouseMove={(e) => handleClassMouseMove(e, slot.classe, slot.plesso)} onMouseLeave={handleClassMouseLeave}>{slot.classe}</span>
                                         </td>
                                         <td className="p-3 text-right">
                                            {log ? (
                                               <span className="bg-green-100 text-green-700 px-3 py-1 rounded text-xs font-bold cursor-help" onMouseMove={(e) => handleMouseMove(e, log.docente_sostituto)} onMouseLeave={handleMouseLeave}>{log.docente_sostituto}</span>
                                            ) : userRole?.type !== 'GUEST' ? (
                                               <button onClick={() => openCandidateSearch(slot)} className="text-teal-600 border border-teal-500 hover:bg-teal-500 hover:text-white px-3 py-1 rounded text-xs font-bold transition-colors">Trova</button>
                                            ) : (
                                               <span className="text-[10px] text-gray-400 bg-gray-100 px-2 py-1 uppercase font-bold rounded-sm">Lettura</span>
                                            )}
                                         </td>
                                      </tr>
                                   )
                                })}
                             </tbody>
                          </table>
                       )}
                    </div>
                 )}
              </div>

              {/* CARD 3: RESOCONTO UFFICIALE E STAMPA */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 lg:col-span-3">
                 <div className="flex justify-between items-center mb-4 print:hidden border-b border-gray-100 pb-3">
                    <h3 className="text-lg font-bold text-gray-800">3. Resoconto Ufficiale Sostituzioni</h3>
                    <div className="flex gap-2">
                       {pendingDrafts && (
                          <button onClick={confermaSostituzioni} className="bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded text-sm font-bold shadow-sm transition-colors flex items-center gap-2">
                             ✅ Conferma Bozze
                          </button>
                       )}
                       <button onClick={() => window.print()} className="bg-[#1a365d] hover:bg-[#12284c] text-white px-4 py-2 rounded text-sm font-bold shadow-sm transition-colors flex items-center gap-2">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"></path></svg>
                          <span>Stampa PDF</span>
                       </button>
                    </div>
                 </div>

                 {/* Intestazione Stampa Sostituzioni */}
                 {renderPrintHeader()}

                 <div className="hidden print:block mb-6 text-center">
                    <h2 className="text-xl font-bold uppercase text-black">Variazione Orario Giornaliero - Sostituzioni</h2>
                    <p className="text-sm mt-1 text-gray-700 capitalize">Del {formatDataEstesa(targetDateStr)}</p>
                 </div>

                 {filteredSubstitutionsLog.filter(l => l.dataISO === targetDateStr).length === 0 ? (
                    <div className="py-8 text-center text-gray-400 bg-gray-50 border border-dashed border-gray-200 text-sm font-semibold print:hidden">
                       Nessuna sostituzione registrata in questa data.
                    </div>
                 ) : (
                    <table className="w-full text-sm text-left border border-gray-200 print:border-black">
                       <thead className="bg-gray-100 print:bg-white print:border-b-2 print:border-black">
                          <tr>
                             <th className="p-2 border-r">Assente</th>
                             <th className="p-2 border-r">Ora</th>
                             <th className="p-2 border-r">Classe</th>
                             <th className="p-2 border-r text-teal-600 print:text-black">Sostituto</th>
                             <th className="p-2 border-r">Modalità</th>
                             <th className="p-2 text-center print:hidden">Azioni Notifica</th>
                          </tr>
                       </thead>
                       <tbody className="divide-y divide-gray-200 print:divide-black">
                          {filteredSubstitutionsLog.filter(l => l.dataISO === targetDateStr).sort((a,b) => a.docente_assente.localeCompare(b.docente_assente) || a.ora.localeCompare(b.ora)).map(log => (
                             <tr key={log.id} className="hover:bg-gray-50 print:break-inside-avoid">
                                <td className="p-2 border-r text-red-500 font-bold print:text-black">
                                   <span className="cursor-help print:cursor-auto" onMouseMove={(e) => handleMouseMove(e, log.docente_assente)} onMouseLeave={handleMouseLeave}>{log.docente_assente}</span>
                                </td>
                                <td className="p-2 border-r font-semibold">{log.ora}</td>
                                <td className="p-2 border-r font-bold">
                                   <span className="cursor-help border-b border-dashed border-gray-300 pb-0.5 hover:text-[#1a365d] print:border-0" onMouseMove={(e) => handleClassMouseMove(e, log.classe, log.plesso)} onMouseLeave={handleClassMouseLeave}>{log.classe}</span>
                                   <span className="text-[10px] text-gray-500 font-normal ml-1">({log.plesso})</span>
                                </td>
                                <td className="p-2 border-r text-green-600 font-bold print:text-black">
                                   <span className="cursor-help print:cursor-auto" onMouseMove={(e) => handleMouseMove(e, log.docente_sostituto)} onMouseLeave={handleMouseLeave}>{log.docente_sostituto}</span>
                                </td>
                                <td className="p-2 border-r text-xs text-gray-700 font-bold">
                                   {log.isDraft && <span className="bg-yellow-100 text-yellow-800 border border-yellow-200 px-1 py-0.5 rounded font-bold text-[9px] mr-2 print:hidden">BOZZA</span>}
                                   {log.modalita}
                                </td>
                                <td className="p-2 print:hidden flex items-center justify-center gap-1.5">
                                   {log.modalita !== 'Variazione Orario' && (
                                      <>
                                         <button onClick={()=>inviaNotificaVirtual(log, 'wa')} className="bg-[#25D366] text-white hover:bg-[#128C7E] px-2 py-1.5 text-[10px] font-bold uppercase transition-colors rounded shadow-sm" title="WhatsApp Web">WA</button>
                                         <button onClick={()=>inviaNotificaVirtual(log, 'mail')} className="bg-blue-500 text-white hover:bg-blue-600 px-2 py-1.5 text-[10px] font-bold uppercase transition-colors rounded shadow-sm" title="Email">@</button>
                                         <button onClick={()=>inviaNotificaVirtual(log, 'copy')} className="bg-gray-200 text-gray-700 hover:bg-gray-300 px-2 py-1.5 text-[10px] font-bold uppercase transition-colors rounded shadow-sm" title="Copia Testo">Copia</button>
                                      </>
                                   )}
                                   <button onClick={() => removeLog(log.id)} className="text-red-400 hover:text-red-600 font-bold text-lg ml-2 leading-none" title="Elimina">&times;</button>
                                </td>
                             </tr>
                          ))}
                       </tbody>
                    </table>
                 )}

                 {/* Firme per la stampa */}
                 <div className="hidden print:flex justify-between mt-16">
                     <div className="text-center w-56">
                         <span className="block text-xs font-bold uppercase">Il Responsabile di Plesso</span>
                         <span className="text-xs italic text-gray-700 mt-1 block">{userRole?.nome}</span>
                     </div>
                     <div className="text-center w-56">
                         <span className="block text-xs font-bold uppercase">Il Dirigente Scolastico</span>
                         <span className="text-xs italic text-gray-700 mt-1 block">Firma autografa omessa ai sensi<br/>dell'art. 3 del D. Lgs. n. 39/1993</span>
                     </div>
                 </div>
              </div>
           </div>
        )}

        {/* ================= TAB ASSEMBLEE SINDACALI ================= */}
        {activeTab === 'ASSEMBLEE' && (
           <div className="grid lg:grid-cols-3 gap-6">
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 lg:col-span-1 print:hidden">
                 <h3 className="text-lg font-bold text-gray-800 mb-4 border-b border-gray-100 pb-2">Dati Assemblea</h3>
                 
                 <div className="mb-4">
                     <label className="block text-xs font-bold text-gray-500 uppercase mb-2">Data Assemblea</label>
                     <input type="date" value={assemblyDateStr} onChange={(e) => setAssemblyDateStr(e.target.value)} className="w-full p-2 border border-gray-300 rounded focus:outline-none focus:border-teal-500" />
                 </div>
                 
                 <div className="flex gap-4 mb-6">
                    <div className="flex-1">
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Ora Inizio</label>
                        <input type="time" value={assemblyStartTime} onChange={(e) => updateAssembly(assemblyDateStr, e.target.value, assemblyEndTime, assemblyTeachersList)} className="w-full p-2 border border-gray-300 rounded font-bold focus:outline-none focus:border-teal-500" />
                    </div>
                    <div className="flex-1">
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Ora Fine</label>
                        <input type="time" value={assemblyEndTime} onChange={(e) => updateAssembly(assemblyDateStr, assemblyStartTime, e.target.value, assemblyTeachersList)} className="w-full p-2 border border-gray-300 rounded font-bold focus:outline-none focus:border-teal-500" />
                    </div>
                 </div>
                 
                 <div className="bg-gray-50 p-3 rounded border border-gray-200 mb-4">
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-2">Aggiungi Docenti Aderenti</label>
                    <div className="flex gap-2 relative">
                       <div className="flex-1 relative">
                           <input
                             type="text"
                             placeholder="Es. ROSSI"
                             value={assemblyTeacherInput}
                             onFocus={() => setActiveDropdown('assembly')}
                             onChange={(e) => { setAssemblyTeacherInput(e.target.value); setActiveDropdown('assembly'); }}
                             onKeyDown={(e) => e.key === 'Enter' && addAssemblyTeacher()}
                             className="w-full p-2 border border-gray-300 rounded uppercase focus:outline-none focus:border-teal-500"
                           />
                           {activeDropdown === 'assembly' && assemblyTeacherInput.length >= 2 && getTeacherSuggestions(assemblyTeacherInput).length > 0 && (
                               <ul className="absolute z-50 w-full bg-white border border-gray-300 rounded shadow-lg max-h-40 overflow-y-auto top-full left-0 mt-1">
                                   {getTeacherSuggestions(assemblyTeacherInput).map(t => (
                                       <li
                                         key={t}
                                         onClick={() => { setAssemblyTeacherInput(t); setActiveDropdown(null); handleMouseLeave(); }}
                                         onMouseMove={(e) => handleMouseMove(e, t)}
                                         onMouseLeave={handleMouseLeave}
                                         className="p-2 text-xs cursor-pointer hover:bg-teal-50 text-gray-700 font-bold uppercase border-b border-gray-100 last:border-0"
                                       >
                                         {t}
                                       </li>
                                   ))}
                               </ul>
                           )}
                       </div>
                       <button onClick={addAssemblyTeacher} className="bg-teal-500 hover:bg-teal-600 text-white px-4 rounded font-bold transition-colors">+</button>
                    </div>
                 </div>

                 <div className="flex flex-wrap gap-2">
                    {filteredAssemblyTeachers.map(t => (
                       <span key={t} className="bg-white border border-gray-200 shadow-sm px-2 py-1.5 text-xs font-bold rounded flex items-center gap-2">
                          <span className="cursor-help" onMouseMove={(e) => handleMouseMove(e, t)} onMouseLeave={handleMouseLeave}>{t}</span>
                          <button onClick={() => updateAssembly(assemblyDateStr, assemblyStartTime, assemblyEndTime, assembliesDB.find(a => a.dataISO === assemblyDateStr).docenti.filter(x => !docentiCorrispondono(x, t)))} className="text-gray-400 hover:text-red-500 bg-gray-100 px-1 rounded">&times;</button>
                       </span>
                    ))}
                 </div>
              </div>

              <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 lg:col-span-2">
                 <div className="flex justify-between items-center mb-4 border-b border-gray-100 pb-3 print:hidden">
                    <h3 className="text-lg font-bold text-gray-800">Risoluzione Impatto sulle Classi</h3>
                    <button onClick={() => window.print()} className="bg-[#1a365d] text-white px-4 py-2 rounded text-sm font-bold shadow-sm">Stampa Circolare</button>
                 </div>
                 
                 {/* Intestazione Stampa Assemblee */}
                 {renderPrintHeader()}

                 {/* DISPOSITIVO LEGALE PER CIRCOLARE ASSEMBLEA */}
                 <div className="hidden print:block mb-8 text-justify text-sm">
                    <h2 className="text-lg font-bold uppercase text-center mb-4">IL DIRIGENTE SCOLASTICO</h2>
                    <p className="mb-2"><strong>VISTA</strong> l’indizione dell’assemblea sindacale territoriale per il giorno {formatDataEstesa(assemblyDateStr)} dalle ore {assemblyStartTime} alle ore {assemblyEndTime};</p>
                    <p className="mb-2"><strong>VISTE</strong> le dichiarazioni di adesione del personale docente e valutato l’impatto sull'orario delle lezioni;</p>
                    <p className="mb-2"><strong>RITENUTO</strong> necessario garantire la sicurezza e la vigilanza degli alunni, nonché informare tempestivamente le famiglie circa le variazioni di orario;</p>
                    <h3 className="text-md font-bold text-center my-4">DISPONE</h3>
                    <p className="mb-4">Per il giorno <strong>{formatDataEstesa(assemblyDateStr)}</strong>, le classi del plesso di <strong>{userRole?.plesso}</strong> subiranno le seguenti variazioni di orario. I docenti in servizio nelle ore immediatamente precedenti all’uscita anticipata o successive all’ingresso posticipato cureranno la tempestiva annotazione sul registro di classe e ne verificheranno la presa visione da parte delle famiglie.</p>
                 </div>

                 <table className="w-full text-sm text-left">
                    <thead className="bg-gray-100 print:bg-white print:border-b-2 print:border-black">
                       <tr><th className="p-2 font-bold text-gray-600">Classe</th><th className="p-2 font-bold text-gray-600 print:hidden">Ore Impattate</th><th className="p-2 font-bold text-gray-600 print:hidden">Decisione Dettagliata</th><th className="p-2 font-bold text-gray-800 hidden print:table-cell">Disposizione Orario</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 print:divide-gray-300">
                       {getAssemblyImpact().map((slot, i) => (
                          <tr key={i} className="hover:bg-gray-50 print:break-inside-avoid">
                             <td className="p-2 font-bold text-base">
                                <span className="cursor-help border-b border-dashed border-gray-300 pb-0.5 hover:text-[#1a365d] print:border-0" onMouseMove={(e) => handleClassMouseMove(e, slot.classe, slot.plesso)} onMouseLeave={handleClassMouseLeave}>{slot.classe}</span>
                             </td>
                             <td className="p-2 font-semibold text-gray-700 print:hidden text-xs">{slot.ora}</td>
                             <td className="p-2 print:hidden">
                                <span className={`text-xs font-bold px-2 py-1.5 rounded border ${slot.status === 'REGOLARE' ? 'bg-green-50 text-green-700 border-green-200' : slot.status.includes('VARIAZIONI') ? 'bg-orange-50 text-orange-700 border-orange-200' : 'bg-red-50 text-red-700 border-red-200'}`}>{slot.note}</span>
                             </td>
                             <td className="p-2 font-bold text-black hidden print:table-cell">
                                {slot.status === 'REGOLARE' ? 'ORARIO REGOLARE' : slot.note}
                             </td>
                          </tr>
                       ))}
                    </tbody>
                 </table>

                 {/* Firme per la stampa */}
                 <div className="hidden print:flex justify-between mt-16">
                     <div className="text-center w-56">
                         <span className="block text-xs font-bold uppercase">Il Responsabile di Plesso</span>
                         <span className="text-xs italic text-gray-700 mt-1 block">{userRole?.nome}</span>
                     </div>
                     <div className="text-center w-56">
                         <span className="block text-xs font-bold uppercase">Il Dirigente Scolastico</span>
                         <span className="text-xs italic text-gray-700 mt-1 block">Firma autografa omessa ai sensi<br/>dell'art. 3 del D. Lgs. n. 39/1993</span>
                     </div>
                 </div>
              </div>
           </div>
        )}

        {/* ================= TAB ARCHIVIO STORICO ================= */}
        {activeTab === 'STORICO' && (
           <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
              <div className="flex justify-between items-center mb-6 border-b border-gray-100 pb-4">
                 <div>
                    <h3 className="text-lg font-bold text-gray-800">Archivio Permanente Sostituzioni</h3>
                    <p className="text-xs text-gray-500 font-semibold mt-1">Sincronizzato sul Cloud Firebase</p>
                 </div>
                 <div className="flex gap-4 items-center">
                    <input type="date" value={selectedHistoryDate} onChange={(e) => setSelectedHistoryDate(e.target.value)} className="border border-gray-300 p-2 rounded text-sm focus:outline-none focus:border-teal-500" />
                    {userRole?.type === 'VICEPRESIDENZA' && (
                       <button onClick={svuotaArchivioStorico} className="bg-red-50 text-red-600 border border-red-200 hover:bg-red-500 hover:text-white px-3 py-2 text-xs font-bold uppercase rounded transition-colors">Svuota Storico</button>
                    )}
                 </div>
              </div>
              <div className="overflow-x-auto">
                 <table className="min-w-full text-sm text-left whitespace-nowrap">
                    <thead className="bg-gray-100 border-b border-gray-200">
                       <tr><th className="p-3 font-bold text-gray-600 uppercase text-xs">Data</th><th className="p-3 font-bold text-gray-600 uppercase text-xs">Plesso</th><th className="p-3 font-bold text-gray-600 uppercase text-xs">Assente</th><th className="p-3 font-bold text-gray-600 uppercase text-xs">Ora / Classe</th><th className="p-3 font-bold text-gray-600 uppercase text-xs">Sostituto</th><th className="p-3 font-bold text-gray-600 uppercase text-xs">Firma / Mod.</th></tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                       {filteredHistoricalLogs.filter(log => !selectedHistoryDate || log.dataISO === selectedHistoryDate).map((log) => (
                          <tr key={log.id} className="hover:bg-gray-50">
                             <td className="p-3 font-semibold text-gray-600">{formatDataEstesa(log.dataISO)}</td>
                             <td className="p-3 font-bold text-xs">{log.plesso}</td>
                             <td className="p-3 text-red-500 font-bold">
                                <span className="cursor-help" onMouseMove={(e) => handleMouseMove(e, log.docente_assente)} onMouseLeave={handleMouseLeave}>{log.docente_assente}</span>
                             </td>
                             <td className="p-3 font-semibold text-gray-800">
                                {log.ora} <span className="font-bold ml-1 cursor-help border-b border-dashed border-gray-300 hover:text-[#1a365d]" onMouseMove={(e) => handleClassMouseMove(e, log.classe, log.plesso)} onMouseLeave={handleClassMouseLeave}>{log.classe}</span>
                             </td>
                             <td className="p-3 text-green-600 font-bold">
                                <span className="cursor-help" onMouseMove={(e) => handleMouseMove(e, log.docente_sostituto)} onMouseLeave={handleMouseLeave}>{log.docente_sostituto}</span>
                             </td>
                             <td className="p-3 text-[10px] text-gray-500 font-semibold tracking-wide">
                                <div className="uppercase font-bold text-gray-700">{log.modalita}</div>
                                <div className="text-gray-400 mt-0.5">{log.responsabile_firma}</div>
                             </td>
                          </tr>
                       ))}
                    </tbody>
                 </table>
              </div>
           </div>
        )}

        {/* ================= TAB RECUPERO ORE (PERMESSI PARZIALI) ================= */}
        {activeTab === 'RECUPERO' && (
           <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
              <div className="flex flex-col md:flex-row justify-between md:items-center gap-3 mb-6 border-b border-gray-100 pb-4">
                 <div>
                    <h3 className="text-lg font-bold text-gray-800">Registro Permessi Orari e Ore da Recuperare</h3>
                    <p className="text-xs text-gray-500 font-semibold mt-1">
                       Verifica le date di permesso che generano il debito orario e rimuovi eventuali inserimenti di test o errati.
                    </p>
                 </div>
              </div>

              {filteredRecuperoOreReport.length === 0 ? (
                 <div className="py-10 text-center text-gray-400 bg-gray-50 border border-dashed border-gray-200 rounded-lg text-sm font-medium">
                    Nessun permesso orario o recupero registrato.
                 </div>
              ) : (
                 <div className="overflow-x-auto">
                    <table className="min-w-full text-sm text-left border border-gray-200">
                       <thead className="bg-gray-100 border-b border-gray-200">
                          <tr>
                             <th className="p-3 font-bold text-gray-600 uppercase text-xs">Docente</th>
                             <th className="p-3 font-bold text-gray-600 uppercase text-xs">Permessi Registrati (Data e Ore)</th>
                             <th className="p-3 font-bold text-gray-600 uppercase text-xs">Recuperi Effettuati</th>
                             <th className="p-3 font-bold text-gray-600 uppercase text-xs text-center">Saldo Da Rendere</th>
                             <th className="p-3 font-bold text-gray-600 uppercase text-xs text-right">Azioni</th>
                          </tr>
                       </thead>
                       <tbody className="divide-y divide-gray-100">
                          {filteredRecuperoOreReport.map(item => (
                             <tr key={item.docente} className="hover:bg-gray-50 align-top">
                                <td className="p-3 font-bold text-gray-800 whitespace-nowrap">
                                   <span className="cursor-help border-b border-dashed border-gray-400 pb-0.5 hover:text-teal-700" onMouseMove={(e) => handleMouseMove(e, item.docente)} onMouseLeave={handleMouseLeave}>
                                      {item.docente}
                                   </span>
                                   <span className="block text-[10px] text-gray-400 font-semibold mt-1">
                                      Permessi: {item.orePermesso}h · Recuperi: {item.oreRecuperate}h
                                   </span>
                                </td>
                                <td className="p-3">
                                   {item.permessiDettaglio.length === 0 ? (
                                      <span className="text-xs text-gray-400 italic">Nessuno</span>
                                   ) : (
                                      <div className="flex flex-wrap gap-1.5">
                                         {item.permessiDettaglio.map(p => (
                                            <span key={p.id} className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 text-red-700 px-2 py-1 rounded text-xs font-semibold">
                                               <span>
                                                  {formatDataBreve(p.dataISO)} ({p.oreEffettive.length > 0 ? p.oreEffettive.map(formatOraLabel).join(', ') : '0h valide'})
                                               </span>
                                               {userRole?.type !== 'GUEST' && (
                                                  <button
                                                     onClick={() => syncAbsences(absentTeachers.filter(a => a.id !== p.id))}
                                                     className="text-red-400 hover:text-red-700 font-bold leading-none ml-0.5"
                                                     title="Elimina questo permesso da Firebase"
                                                  >
                                                     &times;
                                                  </button>
                                               )}
                                            </span>
                                         ))}
                                      </div>
                                   )}
                                </td>
                                <td className="p-3">
                                   {item.recuperiDettaglio.length === 0 ? (
                                      <span className="text-xs text-gray-400 italic">Nessuno</span>
                                   ) : (
                                      <div className="flex flex-wrap gap-1.5">
                                         {item.recuperiDettaglio.map(r => (
                                            <span key={r.id} className="inline-flex items-center gap-1 bg-green-50 border border-green-200 text-green-700 px-2 py-1 rounded text-xs font-semibold">
                                               {formatDataBreve(r.dataISO)} · {formatOraLabel(r.ora)} ({r.classe})
                                               {r.isDraft && <span className="text-[9px] bg-yellow-100 text-yellow-800 px-1 rounded">BOZZA</span>}
                                            </span>
                                         ))}
                                      </div>
                                   )}
                                </td>
                                <td className="p-3 text-center whitespace-nowrap">
                                   {item.daRendere > 0 ? (
                                      <span className="bg-orange-100 text-orange-800 px-3 py-1 rounded-full text-xs font-bold uppercase">
                                         {item.daRendere}h da rendere
                                      </span>
                                   ) : (
                                      <span className="bg-green-100 text-green-700 px-3 py-1 rounded-full text-xs font-bold uppercase">
                                         Pari (0h)
                                      </span>
                                   )}
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                   {userRole?.type !== 'GUEST' && item.permessiDettaglio.length > 0 && (
                                      <button
                                         onClick={() => rimuoviTuttiPermessiDocente(item.docente)}
                                         className="text-red-500 hover:text-white border border-red-300 hover:bg-red-500 px-2.5 py-1 rounded text-[11px] font-bold uppercase transition-colors"
                                      >
                                         Azzera Permessi
                                      </button>
                                   )}
                                </td>
                             </tr>
                          ))}
                       </tbody>
                    </table>
                 </div>
              )}
           </div>
        )}

        {/* ================= TAB RENDICONTAZIONE PAGAMENTI ================= */}
        {activeTab === 'RENDICONTAZIONE' && (
           <>
              {/* MODALE ANTEPRIMA E STAMPA CEDOLINO PERSONALE DOCENTE */}
              {cedolinoPrintTarget && (
                 <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0 print:block">
                    <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full p-6 md:p-8 my-6 print:my-0 print:shadow-none print:max-w-none print:p-0 print:rounded-none">
                       <div className="flex justify-between items-center border-b border-gray-200 pb-3 mb-6 print:hidden">
                          <h3 className="text-lg font-bold text-teal-800">Cedolino Personale — {cedolinoPrintTarget.docente}</h3>
                          <div className="flex gap-2">
                             <button onClick={() => window.print()} className="bg-[#1a365d] hover:bg-[#12284c] text-white px-4 py-2 rounded text-sm font-bold shadow-sm transition-colors flex items-center gap-2">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"></path></svg>
                                Stampa / Salva PDF
                             </button>
                             <button onClick={() => setCedolinoPrintTarget(null)} className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded text-sm font-bold transition-colors">
                                Chiudi
                             </button>
                          </div>
                       </div>

                       {renderPrintHeader(cedolinoPrintTarget.plesso, true)}

                       <div className="mb-6 text-center">
                          <h2 className="text-xl font-bold uppercase text-black">Cedolino Rendicontazione Personale</h2>
                          <p className="text-sm mt-1 text-gray-700 uppercase font-semibold">Ore Eccedenti / Sostituzioni a Pagamento</p>
                       </div>

                       <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-gray-50 border border-gray-300 print:border-black p-4 rounded mb-6 text-sm">
                          <div>
                             <span className="block text-[10px] font-bold uppercase text-gray-500">Docente Beneficiario</span>
                             <span className="font-bold text-base text-black">{cedolinoPrintTarget.docente}</span>
                          </div>
                          <div>
                             <span className="block text-[10px] font-bold uppercase text-gray-500">Plesso</span>
                             <span className="font-bold text-black">{cedolinoPrintTarget.plesso}</span>
                          </div>
                          <div>
                             <span className="block text-[10px] font-bold uppercase text-gray-500">Totale Ore Effettuate</span>
                             <span className="font-bold text-base text-teal-700 print:text-black">{cedolinoPrintTarget.logs.length} {cedolinoPrintTarget.logs.length === 1 ? 'ora' : 'ore'}</span>
                          </div>
                       </div>

                       <table className="w-full text-sm text-left border border-gray-300 print:border-black mb-8">
                          <thead className="bg-gray-100 print:bg-white print:border-b-2 print:border-black">
                             <tr>
                                <th className="p-2 border-r">N.</th>
                                <th className="p-2 border-r">Data</th>
                                <th className="p-2 border-r">Ora</th>
                                <th className="p-2 border-r">Classe</th>
                                <th className="p-2 border-r">Docente Sostituito</th>
                                <th className="p-2 border-r">Tipologia</th>
                                <th className="p-2">Responsabile</th>
                             </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200 print:divide-black">
                             {cedolinoPrintTarget.logs.sort((a,b) => new Date(a.dataISO) - new Date(b.dataISO) || a.ora.localeCompare(b.ora)).map((log, idx) => (
                                <tr key={log.id}>
                                   <td className="p-2 border-r font-semibold">{idx + 1}</td>
                                   <td className="p-2 border-r font-semibold">{formatDataEstesa(log.dataISO)}</td>
                                   <td className="p-2 border-r">{log.ora}</td>
                                   <td className="p-2 border-r font-bold">{log.classe}</td>
                                   <td className="p-2 border-r">{log.docente_assente}</td>
                                   <td className="p-2 border-r text-xs font-semibold">{log.modalita}</td>
                                   <td className="p-2 text-xs italic">{log.responsabile_firma}</td>
                                </tr>
                             ))}
                          </tbody>
                          <tfoot>
                             <tr className="bg-gray-50 print:bg-white border-t-2 border-black font-bold">
                                <td colSpan="6" className="p-2 text-right uppercase">Totale ore da liquidare:</td>
                                <td className="p-2 text-base">{cedolinoPrintTarget.logs.length}</td>
                             </tr>
                          </tfoot>
                       </table>

                       <p className="text-xs text-gray-700 mb-12 text-justify">
                          Il sottoscritto dichiara di aver regolarmente effettuato le ore di sostituzione sopra elencate, al di fuori del proprio orario di servizio obbligatorio, ai fini della liquidazione spettante.
                       </p>

                       <div className="flex justify-between gap-4 mt-10 pt-4">
                          <div className="text-center flex-1">
                             <span className="block text-xs font-bold uppercase">Firma del Docente</span>
                             <span className="text-xs italic text-gray-700 mt-6 block">______________________</span>
                          </div>
                          <div className="text-center flex-1">
                             <span className="block text-xs font-bold uppercase">Il Responsabile di Plesso</span>
                             <span className="text-xs italic text-gray-700 mt-6 block">______________________</span>
                          </div>
                          <div className="text-center flex-1">
                             <span className="block text-xs font-bold uppercase">VISTO: Il Dirigente Scolastico</span>
                             <span className="text-xs italic text-gray-700 mt-6 block">______________________</span>
                          </div>
                       </div>
                    </div>
                 </div>
              )}

              {/* CONTENUTO PRINCIPALE RENDICONTO PLESSO */}
              <div className={`bg-white rounded-xl shadow-sm border border-gray-200 p-5 ${cedolinoPrintTarget ? 'print:hidden' : ''}`}>
                 <div className="flex justify-between items-center mb-6 border-b border-gray-100 pb-4 print:hidden">
                    <div>
                       <h3 className="text-lg font-bold text-gray-800">Rendicontazione Ore a Pagamento</h3>
                       <p className="text-xs text-gray-500 font-semibold mt-1">Stato utilizzo budget per ogni plesso e cedolini personali</p>
                    </div>
                    <button onClick={() => window.print()} className="bg-[#1a365d] hover:bg-[#12284c] text-white px-4 py-2 rounded text-sm font-bold shadow-sm transition-colors flex items-center gap-2">
                       <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"></path></svg>
                       Stampa Rendiconto
                    </button>
                 </div>

                 {renderPrintHeader()}
                 
                 <div className="hidden print:block mb-8 text-center">
                       <h2 className="text-xl font-bold uppercase text-black">Rendicontazione Sostituzioni a Pagamento</h2>
                       <p className="text-sm mt-1 text-gray-700 capitalize">Anno Scolastico In Corso</p>
                 </div>

                 {Object.entries(budgetStats).map(([plesso, data]) => {
                     const max = data.max;
                     const teacherGroups = groupPaidLogsByTeacher(data.logs);
                     return (
                         <div key={plesso} className="mb-8 break-inside-avoid">
                             <div className="flex justify-between items-end mb-2">
                                 <h4 className="font-bold text-lg text-teal-800">{plesso}</h4>
                                 <span className="text-sm font-bold bg-gray-100 px-3 py-1 rounded">Residuo: <span className={max - data.usate <= 5 ? 'text-red-500' : 'text-green-600'}>{max - data.usate} ore</span> / {max}</span>
                             </div>
                             <div className="w-full bg-gray-200 rounded-full h-2.5 mb-4 print:hidden">
                                 <div className={`h-2.5 rounded-full ${data.usate >= max ? 'bg-red-500' : data.usate >= (max*0.8) ? 'bg-yellow-500' : 'bg-green-500'}`} style={{ width: `${Math.min((data.usate / max) * 100, 100)}%` }}></div>
                             </div>

                             {/* RIQUADRO CEDOLINI PERSONALI PER DOCENTE */}
                             {teacherGroups.length > 0 && (
                                 <div className="mb-4 bg-teal-50/60 border border-teal-200 rounded-lg p-3 print:hidden">
                                     <h5 className="text-xs font-bold uppercase text-teal-800 mb-2">Cedolini Personali Docenti ({plesso})</h5>
                                     <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                         {teacherGroups.map(([docente, teacherLogs]) => (
                                             <div key={docente} className="bg-white border border-teal-100 rounded p-2.5 flex justify-between items-center shadow-sm">
                                                 <div>
                                                     <span className="font-bold text-xs text-gray-800 block">{docente}</span>
                                                     <span className="text-[11px] font-semibold text-teal-600">{teacherLogs.length} {teacherLogs.length === 1 ? 'ora' : 'ore'} a pagamento</span>
                                                 </div>
                                                 <button
                                                     onClick={() => setCedolinoPrintTarget({ plesso, docente, logs: teacherLogs })}
                                                     className="bg-teal-600 hover:bg-teal-700 text-white px-2.5 py-1.5 rounded text-[11px] font-bold uppercase transition-colors"
                                                 >
                                                     Cedolino
                                                 </button>
                                             </div>
                                         ))}
                                     </div>
                                 </div>
                             )}
                             
                             {data.logs.length > 0 ? (
                                 <table className="w-full text-sm text-left border border-gray-200 print:border-black">
                                     <thead className="bg-gray-50 print:bg-white print:border-b-2 print:border-black">
                                         <tr>
                                             <th className="p-2 border-r">Data</th>
                                             <th className="p-2 border-r">Docente Sostituto (Beneficiario)</th>
                                             <th className="p-2 border-r">Ora / Classe</th>
                                             <th className="p-2 border-r">Docente Assente</th>
                                             <th className="p-2">Firma Responsabile</th>
                                         </tr>
                                     </thead>
                                     <tbody className="divide-y divide-gray-200 print:divide-black">
                                         {data.logs.sort((a,b) => new Date(a.dataISO) - new Date(b.dataISO)).map(log => (
                                             <tr key={log.id} className="hover:bg-gray-50">
                                                 <td className="p-2 border-r font-semibold">{formatDataEstesa(log.dataISO)}</td>
                                                 <td className="p-2 border-r text-green-700 font-bold print:text-black">{log.docente_sostituto}</td>
                                                 <td className="p-2 border-r">
                                                     {log.ora} in <span className="font-bold cursor-help border-b border-dashed border-gray-300 hover:text-[#1a365d] print:border-0" onMouseMove={(e) => handleClassMouseMove(e, log.classe, log.plesso)} onMouseLeave={handleClassMouseLeave}>{log.classe}</span>
                                                 </td>
                                                 <td className="p-2 border-r text-red-500 print:text-gray-700">{log.docente_assente}</td>
                                                 <td className="p-2 text-xs italic">{log.responsabile_firma}</td>
                                             </tr>
                                         ))}
                                     </tbody>
                                 </table>
                             ) : (
                                 <p className="text-sm text-gray-500 italic p-4 bg-gray-50 border border-dashed border-gray-200 rounded">Nessuna sostituzione a pagamento registrata per questo plesso.</p>
                             )}

                             <div className="hidden print:flex justify-between mt-12 mb-8">
                                <div className="text-center w-56">
                                    <span className="block text-xs font-bold uppercase">Il Responsabile di Plesso</span>
                                    <span className="text-xs italic text-gray-700 mt-1 block">________________________</span>
                                </div>
                                <div className="text-center w-56">
                                    <span className="block text-xs font-bold uppercase">VISTO: Il Dirigente Scolastico</span>
                                    <span className="text-xs italic text-gray-700 mt-1 block">________________________</span>
                                </div>
                             </div>
                         </div>
                     );
                 })}
              </div>
           </>
        )}

        {/* ================= TAB DATABASE ORARI (VICEPRESIDENZA) ================= */}
        {activeTab === 'DATABASE' && userRole?.type === 'VICEPRESIDENZA' && (
           <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
              <div className="flex justify-between items-center mb-6 bg-gray-800 text-white p-5 rounded-lg border-b-4 border-teal-500">
                 <div>
                    <h3 className="text-lg font-bold">Gestore Database Orari</h3>
                    <p className="text-xs text-gray-300 mt-1">{dbMessage || "Pannello Amministratore Cloud"}</p>
                 </div>
                 <button onClick={() => { if(window.confirm("ATTENZIONE: Eliminare l'intero database orari (Curriculari + Sostegno)?")) svuotaDatabaseAssoluto() }} className="border border-red-500 text-red-400 px-4 py-2 text-xs font-bold uppercase rounded hover:bg-red-500 hover:text-white transition-colors">Svuota Tutto</button>
              </div>

              {/* Modifica Budget per Plesso */}
              <div className="mb-6 bg-gray-50 p-4 border border-gray-200 rounded-lg">
                  <h4 className="font-bold text-gray-800 mb-3 uppercase text-xs">Gestione Budget Plessi</h4>
                  <div className="flex flex-wrap gap-2">
                      {["NICOLOSI", "PEDARA", "TRECASTAGNI", "SANTA MARIA DI LICODIA", "PATERNO'"].map(p => (
                          <div key={p} className="bg-white border border-gray-300 rounded px-3 py-2 flex items-center gap-3 shadow-sm flex-1 min-w-[200px]">
                              <span className="text-xs font-bold text-gray-700 w-1/2 truncate" title={p}>{p}</span>
                              {editingBudgetPlesso === p ? (
                                  <div className="flex gap-1 w-1/2">
                                      <input type="number" className="w-full text-xs p-1 border border-teal-500 rounded focus:outline-none" value={budgetInputValue} onChange={(e) => setBudgetInputValue(e.target.value)} onKeyDown={(e) => { if(e.key === 'Enter'){ saveBudgetConfigToCloud({...budgetConfig, [p]: parseInt(budgetInputValue) || 0}) } }} autoFocus />
                                      <button onClick={() => saveBudgetConfigToCloud({...budgetConfig, [p]: parseInt(budgetInputValue) || 0})} className="bg-teal-500 text-white px-2 py-1 rounded text-xs">OK</button>
                                  </div>
                              ) : (
                                  <div className="flex justify-between w-1/2 items-center">
                                      <span className="text-sm font-bold text-teal-600">{getPlessoBudgetMax(p)} <span className="text-[10px] text-gray-400">ore</span></span>
                                      <button onClick={() => { setEditingBudgetPlesso(p); setBudgetInputValue(getPlessoBudgetMax(p)); }} className="text-gray-400 hover:text-teal-600 text-[10px] font-bold uppercase">Modifica</button>
                                  </div>
                              )}
                          </div>
                      ))}
                  </div>
              </div>

              <div className="grid md:grid-cols-2 gap-4 mb-6">
                 {/* Card Curriculari */}
                 <div className="border border-gray-300 p-4 bg-white rounded-lg flex flex-col justify-between shadow-sm">
                    <div>
                        <h4 className="font-bold text-gray-800 uppercase text-sm mb-1">Orario Curriculare</h4>
                        <p className="text-xs text-gray-500 mb-4">I nuovi caricamenti andranno a sostituire solo l'orario curriculare esistente.</p>
                    </div>
                    <div className="flex gap-2 mt-auto">
                        <label className="flex-1 bg-teal-50 hover:bg-teal-100 border border-teal-500 text-teal-700 text-center py-2 rounded cursor-pointer text-xs font-bold uppercase transition-colors">
                           Carica CSV
                           <input type="file" accept=".csv" className="hidden" disabled={isSyncing} onChange={(e) => handleFileUpload(e, 'CURRICULARE')} />
                        </label>
                        <button onClick={() => svuotaDatabaseParziale('CURRICULARE')} disabled={isSyncing} className="flex-1 bg-red-50 hover:bg-red-100 border border-red-500 text-red-600 py-2 rounded text-xs font-bold uppercase transition-colors disabled:opacity-50">Svuota Solo Curriculari</button>
                    </div>
                 </div>

                 {/* Card Sostegno */}
                 <div className="border border-gray-300 p-4 bg-white rounded-lg flex flex-col justify-between shadow-sm">
                    <div>
                        <h4 className="font-bold text-gray-800 uppercase text-sm mb-1">Orario Sostegno</h4>
                        <p className="text-xs text-gray-500 mb-4">I nuovi caricamenti andranno a sostituire solo l'orario di sostegno esistente.</p>
                    </div>
                    <div className="flex gap-2 mt-auto">
                        <label className="flex-1 bg-teal-50 hover:bg-teal-100 border border-teal-500 text-teal-700 text-center py-2 rounded cursor-pointer text-xs font-bold uppercase transition-colors">
                           Carica CSV
                           <input type="file" accept=".csv" className="hidden" disabled={isSyncing} onChange={(e) => handleFileUpload(e, 'SOSTEGNO')} />
                        </label>
                        <button onClick={() => svuotaDatabaseParziale('SOSTEGNO')} disabled={isSyncing} className="flex-1 bg-red-50 hover:bg-red-100 border border-red-500 text-red-600 py-2 rounded text-xs font-bold uppercase transition-colors disabled:opacity-50">Svuota Solo Sostegno</button>
                    </div>
                 </div>
              </div>

              {/* Sezione di Ricerca nel DB Orari */}
              <div className="flex border-b border-gray-200 mb-5">
                  <button onClick={() => { setDbRuoloTab('CURRICULARE'); setCurrentPage(1); }} className={`px-4 py-2 font-bold text-xs uppercase transition-colors border-b-2 ${dbRuoloTab === 'CURRICULARE' ? 'border-teal-500 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
                      Curriculari <span className="ml-1 bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-sm">{scheduleDB.filter(r => r.ruolo === 'CURRICULARE').length}</span>
                  </button>
                  <button onClick={() => { setDbRuoloTab('SOSTEGNO'); setCurrentPage(1); }} className={`px-4 py-2 font-bold text-xs uppercase transition-colors border-b-2 ${dbRuoloTab === 'SOSTEGNO' ? 'border-teal-500 text-teal-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
                      Sostegno <span className="ml-1 bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded-sm">{scheduleDB.filter(r => r.ruolo === 'SOSTEGNO').length}</span>
                  </button>
              </div>

              <div className="flex flex-col md:flex-row gap-3 mb-5">
                  <input type="text" placeholder={`Cerca in ${dbRuoloTab.toLowerCase()}...`} className="flex-1 px-3 py-2 bg-white border border-gray-300 text-sm focus:outline-none focus:border-teal-500 uppercase rounded" value={dbSearchTerm} onChange={(e) => { setDbSearchTerm(e.target.value.toUpperCase()); setCurrentPage(1); }} />
                  {dbSearchTerm && (
                      <button onClick={() => {
                          const existingContact = contactsDB[dbSearchTerm] || { email: '', telefono: '' };
                          setContactForm(existingContact);
                          setEditingContact(true);
                      }} className="px-4 py-2 bg-gray-700 text-white font-bold text-xs uppercase hover:bg-gray-800 transition-colors rounded">
                          Rubrica {dbSearchTerm}
                      </button>
                  )}
              </div>

              {editingContact && (
                  <div className="mb-5 p-4 bg-gray-50 border border-gray-200 rounded-lg">
                      <h3 className="font-bold text-[#333333] mb-2 text-sm uppercase">Contatti: {dbSearchTerm}</h3>
                      <div className="flex gap-2">
                          <input type="email" className="flex-1 p-2 bg-white border border-gray-300 text-sm focus:outline-none focus:border-teal-500 rounded" value={contactForm.email} onChange={e=>setContactForm({...contactForm, email:e.target.value})} placeholder="Email"/>
                          <input type="text" className="flex-1 p-2 bg-white border border-gray-300 text-sm focus:outline-none focus:border-teal-500 rounded" value={contactForm.telefono} onChange={e=>setContactForm({...contactForm, telefono:e.target.value})} placeholder="Cellulare (+39...)"/>
                          <button onClick={() => saveContactsToCloud({ ...contactsDB, [dbSearchTerm]: contactForm })} className="px-4 py-2 bg-green-500 hover:bg-green-600 text-white text-xs font-bold uppercase transition-colors rounded">Salva</button>
                          <button onClick={() => setEditingContact(false)} className="px-4 py-2 border border-gray-300 text-gray-600 text-xs font-bold uppercase transition-colors bg-white hover:bg-gray-50 rounded">Annulla</button>
                      </div>
                  </div>
              )}

              <div className="overflow-x-auto border border-gray-200 rounded-lg">
                  <table className="min-w-full text-left text-sm whitespace-nowrap">
                      <thead className="bg-gray-100 border-b border-gray-200">
                          <tr>
                              <th className="px-3 py-2 font-bold text-gray-600 text-xs uppercase">Docente</th>
                              <th className="px-3 py-2 font-bold text-gray-600 text-xs uppercase">Giorno / Ora</th>
                              <th className="px-3 py-2 font-bold text-gray-600 text-xs uppercase">Classe</th>
                              <th className="px-3 py-2 font-bold text-gray-600 text-xs uppercase">Plesso</th>
                              <th className="px-3 py-2 text-right"></th>
                          </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white">
                          {paginatedDbRows.map((row) => (
                              <tr key={row.id} className="hover:bg-gray-50">
                                  <td className="px-3 py-2 font-bold text-[#333333]">
                                      <span className="cursor-help" onMouseMove={(e) => handleMouseMove(e, row.docente)} onMouseLeave={handleMouseLeave}>{row.docente}</span>
                                      {contactsDB[row.docente] && <span className="text-[10px] text-[#25D366] ml-1" title="Contatto in rubrica">💬</span>}
                                  </td>
                                  <td className="px-3 py-2 text-gray-600 font-semibold">{row.giorno} <span className="text-gray-400 ml-1">({row.ora})</span></td>
                                  <td className="px-3 py-2 font-bold cursor-pointer" onClick={() => startEditingClass(row)}>
                                      {editingRow === row.id ? (
                                          <input type="text" className="border border-teal-500 px-2 py-0.5 w-24 text-sm uppercase focus:outline-none rounded" value={editValue} onChange={(e) => setEditValue(e.target.value)} onBlur={() => saveEditedClass(row.id)} onKeyDown={(e) => e.key === 'Enter' && saveEditedClass(row.id)} autoFocus />
                                      ) : (
                                          <span className="text-teal-600 hover:underline cursor-help" title="Clicca per modificare" onMouseMove={(e) => handleClassMouseMove(e, row.classe, row.plesso)} onMouseLeave={handleClassMouseLeave}>{row.classe}</span>
                                      )}
                                  </td>
                                  <td className="px-3 py-2 text-[10px] font-bold text-gray-500 uppercase tracking-wide">{row.plesso}</td>
                                  <td className="px-3 py-2 text-right">
                                      <button onClick={() => { if(window.confirm("Eliminare questa ora dal database?")) saveDatabaseToCloud(scheduleDB.filter(item => item.id !== row.id)) }} className="text-red-400 hover:text-red-600 text-xs font-bold uppercase transition-colors">Elimina</button>
                                  </td>
                              </tr>
                          ))}
                      </tbody>
                  </table>
              </div>

              {totalPages > 1 && (
                  <div className="flex justify-between items-center mt-4">
                      <button onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))} disabled={currentPage === 1} className="px-3 py-1 bg-gray-100 text-gray-600 font-bold text-xs uppercase disabled:opacity-50 rounded">Indietro</button>
                      <span className="text-xs font-semibold text-gray-500 uppercase">Pagina {currentPage} di {totalPages}</span>
                      <button onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))} disabled={currentPage === totalPages} className="px-3 py-1 bg-gray-100 text-gray-600 font-bold text-xs uppercase disabled:opacity-50 rounded">Avanti</button>
                  </div>
              )}
           </div>
        )}

      </main>
    </div>
  );
}