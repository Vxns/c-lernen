const MODULE_URL = "data/module8.json";

const PISTON_BASE = "https://emkc.org/api/v2/piston";
const PISTON_RUNTIMES = `${PISTON_BASE}/runtimes`;
const PISTON_EXECUTE = `${PISTON_BASE}/execute`;

let editor;
let moduleData;
let cppRuntime = { language: "cpp", version: "*" };
let currentTaskIndex = 0;

function $(id){ return document.getElementById(id); }

function setStatus(text, ok=null){
  const el = $("status");
  el.textContent = text;
  el.className = "badge" + (ok===true ? " status-ok" : ok===false ? " status-bad" : "");
}

function normalizeOutput(s){
  return (s ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trimEnd();
}

async function fetchJSON(url){
  const r = await fetch(url, { cache: "no-store" });
  if(!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  return await r.json();
}

async function detectCppRuntime(){
  const runtimes = await fetchJSON(PISTON_RUNTIMES);
  const candidates = runtimes.filter(rt => {
    const lang = (rt.language || "").toLowerCase();
    const aliases = (rt.aliases || []).map(a => (a||"").toLowerCase());
    return lang === "cpp" || aliases.includes("c++") || aliases.includes("cpp");
  });
  if(candidates.length){
    const pick = candidates[0];
    cppRuntime = { language: pick.language, version: pick.version };
  }
  $("runtimeInfo").textContent = `Runtime: ${cppRuntime.language} ${cppRuntime.version}`;
}

async function pistonExecute({ code, stdin = "" }){
  const payload = {
    language: cppRuntime.language,
    version: cppRuntime.version,
    files: [{ name: "main.cpp", content: code }],
    stdin
  };

  const r = await fetch(PISTON_EXECUTE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if(!r.ok){
    const t = await r.text();
    throw new Error(`Execute failed: ${r.status} ${r.statusText}\n${t}`);
  }
  return await r.json();
}

function renderLesson(lesson){
  const el = $("lessonContent");
  el.innerHTML = `
    <div class="kv">
      <span class="badge">${lesson.id}</span>
      <strong>${lesson.title}</strong>
    </div>
    <p>${lesson.summary}</p>
    <hr/>
    ${lesson.points.map(p=>`<p>• ${p}</p>`).join("")}
    ${lesson.miniCheck?.length ? `<hr/><strong>Mini-Check</strong>${lesson.miniCheck.map(q=>`<p>– ${q}</p>`).join("")}` : ""}
  `;
}

function setActiveTaskButton(idx){
  const buttons = document.querySelectorAll("#taskList button");
  buttons.forEach((b,i)=> b.classList.toggle("active", i===idx));
}

function renderTask(task){
  $("taskDifficulty").textContent = task.difficulty;
  $("taskTopic").textContent = task.topic;

  $("taskHeader").innerHTML = `
    <div class="kv">
      <span class="badge">${task.id}</span>
      <strong>${task.title}</strong>
    </div>
  `;

  $("taskStatement").innerHTML = `
    <p>${task.statement}</p>
    ${task.expectedIO ? `<hr/><p><strong>Erwartetes I/O-Format</strong><br/><small>${task.expectedIO}</small></p>` : ""}
  `;

  $("stdin").value = task.defaultStdin || "";
  editor.setValue(task.starterCode);
  $("output").textContent = "(noch keine Ausgabe)";
  setStatus("bereit");

  // hints/solution
  const hintsBox = $("hintsBox");
  const solutionBox = $("solutionBox");
  hintsBox.style.display = "none";
  solutionBox.style.display = "none";

  const hintsList = $("hintsList");
  const hints = task.hints || [];
  hintsList.innerHTML = hints.length
    ? `<ol>${hints.map(h => `<li>${h}</li>`).join("")}</ol>`
    : `<p class="subtle">Für diese Aufgabe sind noch keine Hilfen hinterlegt.</p>`;

  const solutionCode = $("solutionCode");
  solutionCode.textContent = task.solution || "Für diese Aufgabe ist noch keine Lösung hinterlegt.";
}

function currentTask(){
  return moduleData.tasks[currentTaskIndex];
}

async function runOnce(){
  const code = editor.getValue();
  const stdin = $("stdin").value ?? "";
  setStatus("läuft…");
  $("runBtn").disabled = true;
  $("submitBtn").disabled = true;

  try{
    const res = await pistonExecute({ code, stdin });
    const stdout = normalizeOutput(res.run?.stdout || "");
    const stderr = normalizeOutput(res.run?.stderr || "");
    const compileErr = normalizeOutput(res.compile?.stderr || "");

    let out = "";
    if(compileErr) out += `--- compile stderr ---\n${compileErr}\n\n`;
    if(stderr) out += `--- run stderr ---\n${stderr}\n\n`;
    out += stdout;

    $("output").textContent = out || "(keine Ausgabe)";
    setStatus("fertig", true);
  }catch(e){
    $("output").textContent = String(e);
    setStatus("Fehler", false);
  }finally{
    $("runBtn").disabled = false;
    $("submitBtn").disabled = false;
  }
}

async function submitTests(task){
  const code = editor.getValue();
  setStatus("tests laufen…");
  $("runBtn").disabled = true;
  $("submitBtn").disabled = true;

  try{
    const results = [];
    for(const tc of task.tests){
      const res = await pistonExecute({ code, stdin: tc.stdin || "" });
      const stdout = normalizeOutput(res.run?.stdout || "");
      const stderr = normalizeOutput(res.run?.stderr || "");
      const compileErr = normalizeOutput(res.compile?.stderr || "");

      const expected = normalizeOutput(tc.expectedStdout || "");
      const pass = !compileErr && !stderr && stdout === expected;

      results.push({ name: tc.name, pass, stdout, expected, compileErr, stderr });
    }

    const failed = results.filter(r => !r.pass);
    if(!failed.length){
      $("output").textContent = "Alle Tests bestanden.";
      setStatus("bestanden", true);
      return;
    }

    const f = failed[0];
    let msg = `Test fehlgeschlagen: ${f.name}\n\n`;
    if(f.compileErr) msg += `--- compile stderr ---\n${f.compileErr}\n\n`;
    if(f.stderr) msg += `--- run stderr ---\n${f.stderr}\n\n`;
    msg += `--- erwartet (stdout) ---\n${f.expected}\n\n--- erhalten (stdout) ---\n${f.stdout}\n`;

    $("output").textContent = msg;
    setStatus(`nicht bestanden (${failed.length}/${results.length})`, false);
  }catch(e){
    $("output").textContent = String(e);
    setStatus("Fehler", false);
  }finally{
    $("runBtn").disabled = false;
    $("submitBtn").disabled = false;
  }
}

function buildTaskList(){
  const ul = $("taskList");
  ul.innerHTML = "";
  moduleData.tasks.forEach((t, idx)=>{
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.innerHTML = `<div><strong>${t.id}</strong> – ${t.title}</div><div class="subtle">${t.topic} • ${t.difficulty}</div>`;
    btn.addEventListener("click", ()=>{
      currentTaskIndex = idx;
      setActiveTaskButton(idx);
      renderTask(currentTask());
    });
    li.appendChild(btn);
    ul.appendChild(li);
  });
  setActiveTaskButton(currentTaskIndex);
}

async function init(){
  moduleData = await fetchJSON(MODULE_URL);

  // lessons
  const lessonSelect = $("lessonSelect");
  moduleData.lessons.forEach((l, idx)=>{
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = l.title;
    lessonSelect.appendChild(opt);
  });

  // Monaco
  await new Promise((resolve)=>{
    window.require.config({ paths: { vs: "https://cdn.jsdelivr.net/npm/monaco-editor@0.50.0/min/vs" }});
    window.require(["vs/editor/editor.main"], function () {
      editor = monaco.editor.create(document.getElementById("editor"), {
        value: "",
        language: "cpp",
        theme: "vs-dark",
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 14
      });
      resolve();
    });
  });

  await detectCppRuntime();

  // events
  lessonSelect.addEventListener("change", ()=>{
    renderLesson(moduleData.lessons[Number(lessonSelect.value)]);
  });

  $("runBtn").addEventListener("click", runOnce);
  $("submitBtn").addEventListener("click", ()=> submitTests(currentTask()) );

  $("hintBtn").addEventListener("click", ()=>{
    const box = $("hintsBox");
    box.style.display = (box.style.display === "none" || box.style.display === "") ? "block" : "none";
  });

  $("solutionBtn").addEventListener("click", ()=>{
    const box = $("solutionBox");
    box.style.display = (box.style.display === "none" || box.style.display === "") ? "block" : "none";
  });

  $("loadSolutionBtn").addEventListener("click", ()=>{
    const t = currentTask();
    if(t.solution) editor.setValue(t.solution);
  });

  // defaults
  lessonSelect.value = "0";
  renderLesson(moduleData.lessons[0]);

  buildTaskList();
  renderTask(currentTask());
}

init().catch(e=>{
  console.error(e);
  setStatus("Init-Fehler", false);
  $("output").textContent = String(e);
});
