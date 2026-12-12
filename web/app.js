"use strict";
const $ = id => document.getElementById(id);
const main = $("main"), statusbar = $("status"), dialog = $("dialog");
const tab = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2,"0")).join("");
const commandId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2,"0")).join("");
const app = {state:null, dictionary:{}, csrf:"", nav:[], view:"work", online:false, note:"", busy:false,
             input:null, loaded:null, report:null, pdf:null, people:[], items:[], slots:0, locale:"de", taps:[]};
const active = () => ["guide","waiting","review"].includes(app.state?.draft?.stage);
const leisure = () => app.state && !app.state.settings.professional && !active();
const lang = () => app.state?.language || app.locale;
const t = (key, values={}) => (lang()==="en" ? app.dictionary[key] || key : key)
    .replace(/\{(\w+)\}/g,(whole,key) => values[key] ?? whole);
const ref = () => ({draft:app.state.draft.id,version:app.state.draft.version});
const node = (tag, cls, text) => {
    const result = document.createElement(tag);
    if (cls) result.className = cls;
    if (text !== undefined) result.textContent = text;
    return result;
};
const replace = (parent,...children) => {
    parent.textContent="";
    parent.append(...children);
};
const action = (title, fn, primary=false) => {
    const button = node("button",primary ? "primary" : "",title);
    button.type = "button";
    button.onclick = fn;
    return button;
};
const B = (key,fn,primary) => action(t(key),fn,primary);
const group = (...items) => {
    const container = node("div","grid");
    container.append(...items);
    return container;
};
const title = key => main.append(node("h1","",t(key)));
const para = (text, cls="") => main.append(node("p",cls,text));
const setStatus = () => {
    statusbar.classList.toggle("stale", !app.online);
    const receiver = app.state?.receiver;
    statusbar.textContent = app.note ? t(app.note) : !app.csrf ? "" : !app.online ?
        t("Verbindung zur Station unterbrochen.") : receiver ?
        "BENNING · " + t(receiver.detail || ({
            waiting:"Verbunden",receiving:"Empfang läuft ...",imported:"Import gespeichert",
            disconnected:"Nicht verbunden",searching:"Suche Tester / USB",simulation:"Simulation",file:"Datei"
        })[receiver.state] || receiver.state) : "";
    $("home").ariaLabel = t("Startseite");
    $("back").ariaLabel = t("Zurück");
    $("settings").ariaLabel = t("Einstellungen");
    $("language").textContent = lang()==="de" ? "DE / EN" : "EN / DE";
    document.documentElement.lang = lang();
    if(app.input?.feedback) {
        const message=app.input.stale ? "Der Entwurf hat sich geändert." :
            !app.online ? "Verbindung zur Station unterbrochen." :
            app.note==="Bitte warten ..." ? "" : app.note;
        app.input.feedback.textContent=message ? t(message) : "";
    }
};
async function http(path, body) {
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(), 4500);
    try {
        const options = {cache:"no-store", credentials:"same-origin", signal:control.signal};
        if (body !== undefined) Object.assign(options,{method:"POST",body:JSON.stringify(body),
            headers:{"Content-Type":"application/json","X-CSRF-Token":app.csrf}});
        const response = await fetch(path,options);
        const data = await response.json();
        if (!response.ok || data.ok===false) {
            const error = new Error(data.error || "Aktion fehlgeschlagen.");
            error.code = response.status;
            throw error;
        }
        return data;
    } finally { clearTimeout(timer); }
}
const query = (op,args={}) => http("/api/command",{op,args,tab}).then(answer => answer.data);
function applySession(value) {
    app.csrf=value.csrf;
    app.admin=value.admin;
    app.adminAvailable=value.admin_available;
}
function adminLogin() {
    title("Administration");
    if(!app.adminAvailable) {
        para(t("Administration ist nur an der Station verfügbar."));
        return;
    }
    const form=node("form","card");
    const input=field(form,"Passwort","",{type:"password",autocomplete:"current-password",required:true,maxLength:128});
    const submit=node("button","primary",t("Anmelden"));
    form.append(submit);
    form.onsubmit=async event=>{
        event.preventDefault(); submit.disabled=true;
        try {
            applySession(await http("/api/login",{password:input.value}));
            app.note="";
            await poll(true);
        } catch(error) { app.note=error.message; setStatus(); }
        finally { input.value=""; submit.disabled=false; }
    };
    main.append(form);
}
async function signOut() {
    try {
        applySession(await http("/api/logout",{}));
        await poll(true);
    } catch(error) {
        app.note=error.message;
        setStatus();
    }
}
async function poll(force=false) {
    if (app.polling || app.busy && !force) return;
    app.polling=true;
    try {
        if(!app.csrf) applySession(await http("/api/session"));
        const next = await query("state");
        const changed = !app.state || JSON.stringify(next)!==JSON.stringify(app.state);
        const newRoute = (next.draft?.stage!==app.state?.draft?.stage ||
                          next.guide?.step!==app.state?.guide?.step);
        const baseChanged=app.state && app.state.download_base!==next.download_base;
        if(baseChanged) app.pdf=null;
        if (app.state && app.state.epoch!==next.epoch) {
            app.note="Die Station wurde neu gestartet.";
            app.loaded=app.pdf=null;
            if(dialog.open && !app.input) dialog.close();
            app.view="work";app.nav=[];
        }
        app.online=true;
        if(app.note==="Verbindung zur Station unterbrochen.") app.note="";
        app.state=next;
        if ((["pet","novelty","novelty-preview","achievements"].includes(app.view)) && !leisure()) {
            app.view="work"; app.nav=[];
            if (dialog.open) dialog.close();
        }
        if (app.input && app.input.draft.id!==next.draft?.id) {
            app.input.stale=true;
        }
        const editing = main.contains(document.activeElement) &&
            ["INPUT","SELECT","TEXTAREA"].includes(document.activeElement.tagName);
        if (!app.input && !dialog.open && (force || changed && !editing)) {
            if(newRoute && app.view==="work") window.scrollTo(0,0);
            render();
            if(baseChanged && app.view==="download" && app.state.download_base) loadPDF();
        }
    } catch(error) {
        app.online=false;
        if (error.code===401) {
            app.csrf="";
            app.admin=false;
            if(dialog.open && !app.input) dialog.close();
            if(!app.input && app.state) render();
        }
    } finally { app.polling=false; setStatus(); }
}
async function cmd(op,args={},options={}) {
    if (!app.online || !app.state || app.busy) return false;
    app.busy=true;
    app.note="Bitte warten ..."; setStatus();
    try {
        const data=(await http("/api/command",{op,args,id:commandId(),epoch:app.state.epoch,tab})).data;
        app.note="";
        if (options.done) options.done(data);
        return true;
    } catch(error) {
        app.note=error.code ? error.message : "Verbindung zur Station unterbrochen. Aktion prüfen.";
        if(error.code===401) {app.csrf="";app.admin=false;}
        if (!error.code || error.code===503 || error.code===401) app.online=false;
        return false;
    } finally {
        app.busy=false;
        if (options.poll!==false) await poll(true);
        setStatus();
    }
}
const draft = (op,args={}) => cmd(op,{...(app.confirmedRef || ref()),...args});
function navigate(view,remember=true) {
    if (app.input || dialog.open) return;
    if (remember && view!==app.view) app.nav.push(app.view);
    app.view=view; app.note=""; window.scrollTo(0,0); render();
}
function back() {
    if (app.nav.length) return navigate(app.nav.pop(),false);
    if (app.view!=="work") return navigate("work",false);
    const stage=app.state?.draft?.stage;
    if (stage==="guide") return draft("guide.back");
    if (stage==="review" || stage==="waiting") return draft("review.back");
    navigate("home",false);
}
function confirm(message,fn) {
    if (dialog.open) return;
    const observed=app.state?.draft ? ref() : null;
    replace(dialog,node("h2","",t("Bestätigen")),node("p","",message.split("\n").map(part=>t(part)).join(" ")),
        group(B("Abbrechen",()=>dialog.close()),B("Bestätigen",()=>{dialog.close();app.confirmedRef=observed;try{fn();}finally{app.confirmedRef=null;}},true)));
    dialog.showModal();
}
function help(message) {
    replace(dialog,node("h2","",t("Hilfe")),node("p","",t(message)),B("Schliessen",()=>dialog.close()));
    dialog.showModal();
}
function field(parent,caption,value,props={}) {
    const label=node("label","",t(caption));
    const control=node("input");
    Object.assign(control,props);
    control.value=value ?? "";
    label.append(control); parent.append(label);
    return control;
}
function options(parent,caption,values,index,change,raw=false) {
    const label=node("label","",t(caption)), select=node("select");
    select.append(...values.map((value,i)=>Object.assign(node("option","",raw ? value : t(value)),{value:i})));
    select.selectedIndex=index;
    select.onchange=()=>change(select.selectedIndex);
    label.append(select); parent.append(label);
}
async function changeField(key,title,value,props={}) {
    if (!app.online || app.input || dialog.open) return;
    const d=app.state.draft, current={...ref()};
    const editor={draft:{...d},field:key,stale:false,timer:null};
    app.input=editor;
    const lease=(on)=>cmd("draft.editor",{active:on,draft:d.id,field:key},{poll:false});
    if (!await lease(true)) { app.input=null; return; }
    editor.timer=setInterval(()=>lease(true),5500);
    const form=node("form");
    const input=field(form,title,value,props);
    const feedback=node("p","badge");
    feedback.setAttribute("role","status");
    editor.feedback=feedback;
    form.append(feedback);
    const submit=node("button","primary",t("Übernehmen"));
    form.append(group(B("Abbrechen",()=>dialog.close()),submit));
    form.onsubmit=async event=>{
        event.preventDefault();
        if (editor.stale) { app.note="Der Entwurf hat sich geändert."; setStatus(); return; }
        submit.disabled=true;
        const ok=await cmd("draft.edit",{...current,previous:{[key]:value},changes:{[key]:input.value}},{poll:false});
        submit.disabled=false;
        if(ok) dialog.close();
        else setStatus();
    };
    dialog.onclose=async ()=>{
        clearInterval(editor.timer);
        app.input=null;
        dialog.onclose=null;
        await lease(false);
        await poll(true);
    };
    replace(dialog,form); dialog.showModal(); input.focus(); input.select();
}
const edit = (d,key,value) => draft("draft.edit",{previous:{[key]:d[key]},changes:{[key]:value}});
function home() {
    title("FMI Printstation"); para(t("Prüfprotokolle"),"badge");
    const d=app.state.draft;
    const begin = mode => cmd("draft.new",{mode},{done:()=>app.view="work"});
    main.append(d && d.stage!=="report" ?
        group(B("Prüfung fortsetzen",()=>navigate("work"),true)) :
        group(B("Geführte Prüfung",()=>begin("guided"),true),B("Direkt",()=>begin("direct"))),
        group(B("Verlauf",history),B("Web-Verbindung",()=>navigate("connection"))));
    if(leisure()) {
        const control=B("Werkstattwolf",()=>homePet(img));
        control.classList.add("mascot");
        const img=node("img","wolf home-wolf");
        img.src="/wolf/"+(Date.now()<(app.petAnimation||0)?"happy":"idle")+".webp";img.alt="";
        control.prepend(img);
        control.setAttribute("aria-label",t("Wolf streicheln. Zweimal tippen zum Öffnen."));
        main.append(control,B("Zum Werkstattwolf",()=>navigate("pet")));
    }
}
function homePet(img) {
    if(!leisure()) return;
    const now=Date.now();
    if(app.petAt && now-app.petAt<=700) {
        app.petAt=0;
        navigate("pet");
        return;
    }
    app.petAt=now;app.petAnimation=now+700;
    img.src="/wolf/happy.webp";
    cmd("personality.pet",{}, {poll:false});
    setTimeout(()=>{if(img.isConnected) img.src="/wolf/idle.webp";},700);
}
function entry(d) {
    title("Prüfung erfassen"); para(t(d.mode==="guided"?"Geführte Prüfung":"Direkt"),"badge");
    if(app.state.recovery_note) para(t(app.state.recovery_note),"badge");
    const panel=node("section");
    panel.append(group(action(t("Prüfnummer")+" · "+(d.ticket || t("Eingeben")),
        ()=>changeField("ticket","Prüfnummer",d.ticket,{maxLength:32,inputMode:"text"})),
        action(t("Gerätebeschreibung")+" · "+(d.device || t("Eingeben")),
        ()=>changeField("device","Gerätebeschreibung",d.device,{maxLength:64}))),
        group(B("Vorlagen",templates),B("Prüfperson",()=>people("work"))));
    options(panel,"Prüfart",["Eingangsprüfung","Zwischenprüfung","Ausgangsprüfung"],d.phase,i=>edit(d,"phase",i));
    main.append(panel,group(B("Prüfung beginnen",()=>draft("exam.start"),true),
        B("Vorhandene Messung",()=>draft("review.find")),
        B("Entwurf verwerfen",()=>confirm("Entwurf verwerfen?",()=>draft("draft.discard",{confirmed:true})))));
}
function art(key,parent=main) {
    if(!key || key==="lcd") return;
    const image=node("img","guide");
    if (["key_i","key_ii","key_leak"].includes(key)) {
        image.src="/symbol/"+key+".png";
        image.classList.add("symbol");
    } else image.src="/art/g_"+key+(lang()==="en"?"_en":"")+".png";
    image.onerror=()=>{if(image.src.endsWith("_en.png")) image.src="/art/g_"+key+".png";else image.remove();};
    image.alt="BENNING ST 725"; parent.append(image);
}
function guide(d,g) {
    title(g.title); para(t("Phase {step}  ·  BENNING ST 725 CH",{step:g.phase}),"badge");
    if(!g.rows?.length) art(g.art);
    if(g.step!=="start" || !g.rows?.length) para(g.instruction[lang()]);
    const cards=node("div","guide-cards");
    for(const [image,heading,body] of g.rows || []) {
        const row=node("div","guide-row");
        art(image,row);
        const words=node("div");
        words.append(node("strong","badge",t(heading)),node("p","",t(body)));
        row.append(words);cards.append(row);
    }
    if(g.rows?.length) main.append(cards);
    if(g.step==="exam") {
        const panel=node("section");
        panel.append(group(action(t("Prüfperson")+(d.examiner && app.people.find(p=>p.id===d.examiner) ?
            " · "+app.people.find(p=>p.id===d.examiner).name : ""),()=>people("work")),
            action(t("Bemerkung")+(d.remarks?" · "+d.remarks:""),()=>changeField("remarks","Bemerkung",d.remarks,{maxLength:64}))));
        const values=["Offen","Ohne Befund","Mangel","Nicht geprüft"];
        options(panel,"Funktion",values,values.indexOf(g.functional),i=>draft("exam.function",{value:values[i]}));
        main.append(panel,group(B(g.stored&&!g.blocked?"Zum Import":"Unvollständig speichern",
            ()=>g.stored&&!g.blocked ? draft("exam.submit") :
                confirm("Unvollständig speichern",()=>draft("exam.submit")),true)));
    } else {
        const choose=i=>draft("guide.choose",{step:g.step,choice:i});
        if (g.actions) {
            para(t("Während der Messung warten. Danach Ergebnis oder Meldung wählen."),"badge");
            main.append(group(...g.actions.primary.map(i=>B(g.choices[i],()=>choose(i))),
                B("Meldung oder Unsicherheit",()=>{
                    if(dialog.open) return;
                    const observed=ref();
                    replace(dialog,node("h2","",t("Anzeige am BENNING")),
                        group(...g.actions.observations.map(i=>B(g.choices[i],()=>{
                            dialog.close();
                            cmd("guide.choose",{...observed,step:g.step,choice:i});
                        }))),B("Abbrechen",()=>dialog.close()));
                    dialog.showModal();
                })));
        } else {
            main.append(group(...g.choices.map((key,i)=>B(key,()=>choose(i),i===0))));
        }
    }
    main.append(group(B("Zurück",()=>draft("guide.back")),B("Hilfe",()=>help(g.help)),
        B("Abbrechen",()=>confirm("Prüfung abbrechen?",()=>draft("guide.cancel",{confirmed:true})))));
}
function importView(review) {
    const s=app.state;
    title(review?"Messung bestätigen":"Messung übertragen");
    if(!review) { art(s.import_art); para(t(s.import_body)); }
    if(s.wait_note) para(t(s.wait_note),"badge");
    if(s.receiver.detail) para(t(s.receiver.detail));
    if(s.receiver.state==="reset-pending"&&s.receiver.reset) {
        main.append(group(B("Speicher-Reset bestätigen",()=>confirm(
            "Speicher am BENNING geleert und USB-Export vollständig empfangen?",
            ()=>draft("import.reset",{confirmed:true,reset:s.receiver.reset}))),
            B("Zurück",()=>draft("review.back"))));
        return;
    }
    const selected=s.selected;
    const brief = row => [row.slot,row.date,t(row.verdict),t(row.class || "")].filter(Boolean).join(" · ");
    if(review) {
        if(selected) {
            para(brief(selected),"badge");
            classReview(selected);
        }
        const start=Math.min(app.slots, Math.max(0, Math.ceil(s.slots.length/12)-1))*12;
        main.append(group(...s.slots.slice(start,start+12).map(row=>action(brief(row),
            ()=>draft("review.select",{record:row.key})))));
        const pager=[];
        if(start>0) pager.push(B("Zurückblättern",()=>{app.slots--;render();}));
        if(start+12<s.slots.length) pager.push(B("Weitere",()=>{app.slots++;render();}));
        main.append(group(...pager));
    } else main.append(group(B("Vorhandene Messung",()=>draft("review.manual"))));
    main.append(group(B("Zurück",()=>draft("review.back"))));
}
const procedureLabels={I:"Klasse I",II:"Klasse II",III:"Klasse III",
    Kabel:"Kabelprüfung",IEC:"Kaltgeräteleitung",Verlängerung:"Verlängerungskabel"};
function classReview(selected) {
    const {selected:chosen,measured,evidence,mismatch}=selected.class_review;
    const measuredLabel=measured ? t(procedureLabels[measured])+
        " ("+t(evidence==="explicit"?"übertragen":"abgeleitet")+")" : t("Nicht übertragen oder nicht eindeutig");
    if(chosen) para(t("Im Leitfaden gewählt: {name}",{name:t(procedureLabels[chosen])}));
    para(t("BENNING-Prüfart: {name}",{name:measuredLabel}));
    for(const [name,value,limit,state] of selected.measurements) {
        para([name,value,state].filter(Boolean).join(" · "));
    }
    const same=selected.origin==="identical", sameMessage="Identischer Datensatz. Wurde die Prüfung neu durchgeführt?";
    const args={record:selected.key,same_reading_confirmed:same};
    if(!mismatch) {
        main.append(group(B("Messung bestätigen",()=>confirm(same?sameMessage:"Messung bestätigen",
            ()=>draft("review.confirm",args)),true)));
        return;
    }
    const warning=node("p","class-warning",t("Die Prüfart weicht ab. Bisherige Sicherheitsbestätigungen gelten für diese Messung nicht."));
    warning.setAttribute("role","alert");
    main.append(warning);
    const resolve=(decision,prompt)=>confirm(prompt+(same?"\n"+sameMessage:""),()=>draft("review.confirm",
        {...args,class_resolution:decision,class_confirmed:true}));
    const choices=[
        B("Ohne Freigabe dokumentieren",()=>resolve("document","Abweichung dokumentieren und ohne Freigabe speichern?")),
        B("Andere Messung wählen",()=>draft("review.manual"),true),
        B("Abbrechen",()=>draft("review.back")),
    ];
    if(evidence==="explicit") choices.unshift(B("Geprüfte Prüfart übernehmen",()=>resolve("adopt",
        "Schutzklasse und Messung am Gerät geprüft? Vollständige Prüfung danach neu durchführen.")));
    main.append(group(...choices));
}
async function read(op,args,done) {
    if(!app.online) return;
    try { done(await query(op,args)); }
    catch(error) { app.note=error.code ? error.message : "Verbindung zur Station unterbrochen."; setStatus(); }
}
function history() { navigate("history"); read("history",{},rows=>{app.history=rows;if(app.view==="history") render();}); }
function templates() { navigate("templates"); read("templates",{},items=>{app.items=items;if(app.view==="templates") render();}); }
function people(returnTo) { app.peopleReturn=returnTo; navigate("people"); refreshPeople(); }
function refreshPeople() { read("people",{},rows=>{app.people=rows;if(app.view==="people" || app.view==="work") render();}); }
function formDialog(caption,value,props,fn) {
    if(dialog.open) return;
    const form=node("form");
    const input=field(form,caption,value,props);
    if(props.type==="password") {
        let shown=false;
        const toggle=B("Anzeigen",()=>{shown=!shown;input.type=shown?"text":"password";toggle.textContent=t(shown?"Verbergen":"Anzeigen");});
        form.append(toggle);
    }
    form.append(group(B("Abbrechen",()=>dialog.close()),node("button","primary",t("Übernehmen"))));
    form.onsubmit=event=>{event.preventDefault();const value=input.value;input.value="";dialog.close();fn(value);};
    replace(dialog,form);dialog.showModal();input.focus();
}
function peopleView() {
    title("Prüfpersonen");
    const add=person=>formDialog("Prüfperson",person?.name,{maxLength:48,required:true},
        name=>cmd("person.save",{name,examiner:person?.id || null},{done:refreshPeople}));
    if(app.admin) main.append(group(B("Neu",()=>add(null),true)));
    for(const p of app.people) {
        const card=node("section"), d=app.state.draft;
        card.append(node("strong","",p.name));
        const pick=B("Auswählen",()=>cmd("person.pick",{...ref(),examiner:p.id},{done:()=>app.view="work"}),true);
        pick.disabled=!p.active||!(d?.stage==="entry" || app.state.guide?.step==="exam");
        if(!app.admin && !p.active) continue;
        card.append(group(pick));
        if(app.admin) card.append(group(B("Bearbeiten",()=>add(p)),
            B(p.active?"Deaktivieren":"Aktivieren",()=>confirm("Änderung bestätigen?",()=>
                cmd("person.active",{examiner:p.id,active:!p.active,confirmed:true},{done:refreshPeople})))));
        main.append(card);
    }
}
const verdicts={PASS:"BESTANDEN",FAIL:"NICHT BESTANDEN",unknown:"UNBEKANNT",partial:"UNVOLLSTÄNDIG",simulation:"SIMULATION"};
function outputLanguage(id) {
    return app.outputChoice?.id===id ? app.outputChoice.language : lang();
}
function showReport(id) {
    title("Prüfprotokoll");
    if (!id) return;
    const cacheKey=id+":"+lang();
    if(app.loaded!==cacheKey) {
        if(app.loading!==cacheKey) {
            app.loading=cacheKey; app.pdf=null;
            read("report.view",{report:id},report=>{app.loaded=cacheKey;app.report=report;render();}).finally(()=>{app.loading=null;});
        }
        return para(t("Bitte warten ..."));
    }
    const r=app.report;
    const kind=r.kind;
    para(t(verdicts[kind] || "UNBEKANNT"),"result "+kind.toLowerCase());
    const fields=node("section");
    for(const [name,value] of r.fields) fields.append(node("p","",t(name)+" · "+value));
    main.append(fields);
    for(const [name,value,limit,result,kind] of r.measurements) {
        para([name,value,limit,result].filter(Boolean).join(" · "),kind.toLowerCase());
    }
    for(const [name,value] of r.checks) para(t(name)+" · "+value);
    main.append(group(action(t("Sprache: {language}",{language:outputLanguage(id).toUpperCase()}),()=>{
        app.outputChoice={id,language:outputLanguage(id)==="en"?"de":"en"};render();
    })));
    main.append(group(B("Beleg drucken",()=>confirm("Beleg jetzt drucken?",()=>cmd("report.print",{report:id,confirmed:true,language:outputLanguage(id)})),true),
        B("PDF / QR-Code",()=>openPDF(id))));
    for (const message of [app.state.print_note]) { if(message) para(t(message)); }
}
function openPDF(id) {
    app.pdf=null;app.pdfId=id;app.pdfLanguage=outputLanguage(id);app.showReportQR=false;
    navigate("download");
    loadPDF();
}
function loadPDF() {
    const id=app.pdfId, base=app.state.download_base;
    cmd("report.qr",{report:id,language:app.pdfLanguage},{done:qr=>{
        if(app.view==="download"&&app.pdfId===id&&app.state.download_base===base) app.pdf=qr;
    }});
}
function downloadView() {
    title("PDF herunterladen");
    const r=app.report;
    if(r) {
        para(t(verdicts[r.kind] || "UNBEKANNT"),"result "+r.kind.toLowerCase());
        for(const [name,value] of r.checks) {
            if(name==="Protokoll" || name==="Freigabe") para(t(name)+" · "+value);
        }
    }
    if(app.pdf && /^https?:\/\//.test(app.pdf.url)) {
        const link=node("a","button",t("PDF herunterladen"));
        const target=new URL(app.pdf.url);
        target.searchParams.set("download","1");
        link.href=target.href;link.rel="noopener noreferrer";
        main.append(group(link,B(app.showReportQR?"QR-Code ausblenden":"QR-Code anzeigen",()=>{
            app.showReportQR=!app.showReportQR;
            render();
        })));
        if(app.showReportQR) {
        const n=app.pdf.modules.length, canvas=node("canvas","qr");
        canvas.width=canvas.height=(n+8)*4;canvas.setAttribute("aria-label","PDF QR");
        const ctx=canvas.getContext("2d");
        ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle="#000";
        app.pdf.modules.forEach((row,y)=>row.forEach((black,x)=>{if(black)ctx.fillRect((x+4)*4,(y+4)*4,4,4);}));
        main.append(canvas);para(app.pdf.url);
        }
    } else {
        para(t(app.state.download_base?"Bitte warten ...":"PDF-Link nicht verfügbar. Bitte erneut öffnen."));
        if(app.state.download_base) main.append(B("Aktualisieren",loadPDF));
    }
    main.append(B("Zurück",back));
}
function connectionView() {
    title("Web-Verbindung");
    const status=app.state.web;
    if(!status?.urls?.length) {
        para(t("Diese Adresse im Stationsnetz öffnen."));
        para(location.origin);
        return;
    }
    para([status.hostname,status.ip,status.port].filter(Boolean).join(" · "));
    for(const url of status.urls) para(url);
}
const config = (key,value) => cmd("settings.save",{values:{[key]:value}});
function settings() {
    if(!app.admin) return adminLogin();
    title("Einstellungen");
    main.append(B("Abmelden",signOut));
    const categories=[["Drucker","printer"],["WLAN","wifi"],["Anzeige","display"],["Prüfgerät","tester"],
        ["Prüfpersonen","people"],["Persönlichkeit","personality"],["System","system"]];
    main.append(group(...categories.map(([text,view])=>{
        const button=B(text,()=>view==="people" ? people("settings") : navigate(view));
        const icon=node("img","category-icon");
        icon.src="/icons/"+view+".svg"; icon.alt="";
        button.prepend(icon);
        button.classList.add("category");
        return button;
    })));
}
function settingsView(view) {
    if(!app.admin) return adminLogin();
    const s=app.state,c=s.settings;
    function valueField(title,key,type="number",maxLength=15) {
        return action(t(title)+" · "+c[key],()=>formDialog(title,String(c[key]),{type:"text",inputMode:type==="number"?"numeric":"decimal",maxLength,required:true},
            v=>config(key,type==="number"&&/^[0-9]+$/.test(v)?Number(v):v)));
    }
    if(view==="printer") {
        title("Drucker"); main.append(group(valueField("IPv4-Adresse","printer_host","text"),valueField("TCP-Port","printer_port","number",5),
            B("TCP-Verbindung testen",()=>cmd("printer.probe")),
            B("Testbeleg drucken",()=>confirm("Beleg jetzt drucken?",()=>cmd("printer.test",{confirmed:true}))),
            B(c.graphic?"Kopf: Grafik":"Kopf: Text",()=>config("graphic",!c.graphic)),valueField("Papiervorschub","feed_mm","number",3)));
        for(const note of [s.print_note,s.probe_note]) if(note) para(t(note));
    } else if(view==="wifi") {
        title("WLAN"); para([s.wifi.ssid,s.wifi.ip,t(s.wifi.note || "")].filter(Boolean).join(" · "));
        const hotspot=s.wifi.ssid==="FMI-RC-Printstation";
        main.append(group(B("Netzwerke suchen",()=>cmd("wifi.scan"),true),
            B(hotspot?"Hotspot beenden":"FMI Hotspot starten",()=>confirm("Änderung bestätigen?",()=>
                cmd(hotspot?"wifi.stop":"wifi.hotspot",{confirmed:true})))));
        main.append(group(...s.wifi.networks.map(net=>action(net.name+" · "+net.signal+"% · "+t(net.security),
            ()=>{const join=password=>cmd("wifi.connect",{network:net.id,password});
                if(net.saved||net.security==="Offen") confirm("WLAN verbinden?",()=>join(""));
                else formDialog("Passwort","",{type:"password",maxLength:64},join);}))));
    } else if(view==="display") {
        title("Anzeige"); main.append(group(valueField("Helligkeit","brightness","number",3),valueField("Standby","standby","number",4)));
    } else if(view==="tester") {
        title("Prüfgerät"); para("BENNING ST 725 · "+(s.receiver.transport || s.receiver.source || s.receiver.mode));
        if(c.tester_mode) main.append(group(...[["auto","Automatisch"],["usb","USB-CSV"],["rs232","RS232-PRINT"],["file","Datei"],["simulation","Simulation"]]
            .map(([mode,text])=>B(text,()=>confirm("Änderung bestätigen?",()=>config("tester_mode",mode)),mode===c.tester_mode))));
    } else if(view==="personality") {
        title("Persönlichkeit");
        main.append(group(B(c.professional?"Professioneller Modus: Ein":"Professioneller Modus: Aus",
            ()=>config("professional",!c.professional),true)));
        if(leisure()) main.append(group(B("Werkstattwolf",()=>navigate("pet"))));
    } else if(view==="system") {
        title("System");
        main.append(group(B("Engineering-Modus",()=>navigate("info")),
            B("Abmelden",signOut)));
        if(s.power.enabled) main.append(group(
            B("Jetzt neu starten",()=>confirm("Station neu starten?",()=>cmd("power.reboot",{confirmed:true}))),
            B("Jetzt ausschalten",()=>confirm("Station ausschalten?",()=>cmd("power.halt",{confirmed:true})))));
        if(s.power.note) para(t(s.power.note));
    }
}
function pet() {
    title("Werkstattwolf");
    const img=node("img","wolf"); img.alt=t("Werkstattwolf"); img.src="/wolf/idle.webp";
    const nap=setTimeout(()=>{if(img.isConnected) img.src="/wolf/sleep.webp";},18000);
    let origin=null, moved=false, paused=0;
    function motion(state,op) {
        if (Date.now()<paused || !leisure()) return;
        paused=Date.now()+850;
        clearTimeout(nap);
        img.src="/wolf/"+state+".webp";
        img.classList.add("reaction");
        if(op) cmd(op,{}, {poll:false});
        setTimeout(()=>{img.src="/wolf/idle.webp";img.classList.remove("reaction");},760);
    }
    img.draggable=false;
    img.onpointerdown=e=>{origin=[e.clientX,e.clientY];moved=false;img.setPointerCapture(e.pointerId);};
    img.onpointermove=e=>{if(origin&&!moved&&Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>28){moved=true;motion("happy","personality.pet");}};
    img.onpointerup=()=>{if(origin&&!moved)motion("happy","personality.pet");origin=null;};
    img.onpointercancel=()=>{origin=null;};
    main.append(img);
    para(t(app.state.personality.pet_reply || ""));
    para(t("Streicheleinheiten")+": "+(app.state.personality.pets || 0));
    para(t("Fiktive Telemetrie: Werkstattlaune stabil."));
    main.append(group(B("Streicheln",()=>motion("happy","personality.pet")),
        B("Leckerli",()=>motion("treat","personality.treat")),B("Awoo",()=>motion("awoo")),
        B("Spassbeleg",()=>navigate("novelty")),B("Werkstatt-Meilensteine",()=>navigate("achievements"))));
}
function achievements() {
    title("Werkstatt-Meilensteine");
    const counts=app.state.personality.achievements;
    if(counts && Object.keys(counts).length) {
        const panel=node("section");
        for(const [key,name,goal] of [["pets","Streicheleinheiten",10],["treats","Leckerli",5],
          ["prints","Gedruckte Prüfbelege",10],["exams","Dokumentierte Prüfungen",10],["switches","Sprachwechsel",5],
          ["seconds","Betriebsstunden",1],["engineering","Engineering-Aufrufe",3]]) {
            const value=key==="seconds"?Math.floor((counts[key] || 0)/3600):counts[key] || 0;
            panel.append(node("p","",(value>=goal?"✓ ":"")+t(name)+" · "+value+" / "+goal));
        }
        main.append(panel);
    }
}
function examinationControl(state) {
    if(state.control==="yours") {
        main.append(B("Anzeige wechseln",()=>confirm("Prüfung für eine andere Anzeige freigeben?",
            ()=>draft("draft.control",{action:"release",confirmed:true}))));
        return true;
    }
    if(!state.control) return true;
    title("Aktive Prüfung");
    if(state.control==="other") {
        para(t("Diese Prüfung wird an einer anderen Anzeige bedient."));
        para(t("Bei Verbindungsverlust wird Fortsetzen nach 20 Sekunden angeboten."));
    } else {
        para(t("Prüfaufbau und Anzeige am Tester vor dem Fortsetzen erneut prüfen."));
        main.append(B("An dieser Anzeige fortsetzen",()=>confirm("Prüfung auf dieser Anzeige fortsetzen?",
            ()=>draft("draft.control",{action:"resume",confirmed:true})),true));
    }
    return false;
}
function noveltyMenu() {
    title("Spassbeleg");
    para(t("SPASSBELEG · OHNE GÜLTIGKEIT"),"badge");
    if(app.noveltyItems) {
        main.append(group(...Object.entries(app.noveltyItems).map(([kind,name])=>B(name,()=>{
            app.noveltyKind=kind;navigate("novelty-preview");
        }))));
    } else if(!app.noveltyLoading) {
        app.noveltyLoading=true;
        http("/novelty.json").then(value=>{app.noveltyItems=value;if(app.view==="novelty") render();})
            .catch(()=>{app.note="Verbindung zur Station unterbrochen.";setStatus();})
            .finally(()=>{app.noveltyLoading=false;});
    }
}
function noveltyPreview() {
    const kind=app.noveltyKind;
    title(app.noveltyItems[kind]);
    const image=node("img","novelty-preview");
    image.src="/novelty/"+kind+"-"+lang()+".png";image.alt=t("Spassbeleg-Vorschau");
    main.append(image,group(B("Spassbeleg drucken",()=>confirm("Spassbeleg drucken?",
        ()=>cmd("novelty.print",{kind,confirmed:true})),true),B("Zurück",back)));
    if(app.state.novelty_note) para(t(app.state.novelty_note));
}
function render() {
    if(!app.state) return;
    $("home").hidden=$("back").hidden=$("settings").hidden=false;
    replace(main);
    const s=app.state, d=s.draft;
    if(app.view==="work") {
        if(active()&&!examinationControl(s)) {setStatus();return;}
        if(d?.stage==="entry") entry(d);
        else if(d?.stage==="guide") guide(d,s.guide);
        else if(d?.stage==="waiting"||d?.stage==="review") importView(d.stage==="review");
        else if(d?.stage==="report") showReport(s.report);
        else home();
    } else if(app.view==="home") home();
    else if(app.view==="settings") settings();
    else if(app.view==="history") {
        title("Verlauf");
        main.append(group(...(app.history || []).map(row=>action([row.ticket,row.device,row.created].filter(Boolean).join(" · "),
            ()=>{app.reportId=row.id;navigate("report");}))));
    } else if(app.view==="report") showReport(app.reportId);
    else if(app.view==="templates") {
        title("Vorlagen");
        main.append(group(...app.items.map(value=>action(value,()=>{edit(d,"device",value);navigate("work");}))));
    } else if(app.view==="people") peopleView();
    else if(app.view==="pet"&&leisure()) pet();
    else if(app.view==="achievements"&&leisure()) achievements();
    else if(app.view==="download") downloadView();
    else if(app.view==="connection") connectionView();
    else if(app.view==="novelty"&&leisure()) noveltyMenu();
    else if(app.view==="novelty-preview"&&leisure()) noveltyPreview();
    else if(app.view==="info") {
        if(!app.admin) return adminLogin();
        title("Engineering-Modus");
        main.append(group(B("Aktualisieren",()=>read("system.info",{},data=>{app.details=data;render();}),true)));
        if(app.details) for(const [name,value] of Object.entries(app.details.system || {})) para(name+" · "+value);
    } else settingsView(app.view);
    setStatus();
}
$("home").onclick=()=>{app.nav=[];navigate("home",false);};
$("back").onclick=back;
$("settings").onclick=()=>navigate("settings");
$("language").onclick=()=>{
    const language=lang()==="en"?"de":"en";
    if(app.state) config("language",language);
};
window.addEventListener("offline",()=>{app.online=false;setStatus();});
window.addEventListener("online",()=>poll(true));
async function start() {
    try { app.dictionary=await http("/locale.json"); } catch {}
    title("FMI Printstation");
    para(t("Verbindung zur Station wird gesucht."));
    await poll(true);
    setInterval(()=>poll(),1400);
}
start();
