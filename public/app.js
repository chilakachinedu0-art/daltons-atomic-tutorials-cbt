const $ = id => document.getElementById(id);
let token = localStorage.getItem("cbt_token");
let user = JSON.parse(localStorage.getItem("cbt_user") || "null");
let authMode = "login", socket = null, activeExam = null, answers = {}, currentQuestion = 0, timerInterval = null, secondsLeft = 0;
$("year").textContent = new Date().getFullYear();

async function api(url, options={}) {
  const res = await fetch(url, { ...options, headers: { "Content-Type":"application/json", ...(token?{Authorization:`Bearer ${token}`}:{ }), ...(options.headers||{}) } });
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
function show(id){$(id).classList.remove("hidden")}
function hide(id){$(id).classList.add("hidden")}
function msg(id,text){$(id).textContent=text||""}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function setSession(data){token=data.token;user=data.user;localStorage.setItem("cbt_token",token);localStorage.setItem("cbt_user",JSON.stringify(user));renderApp();}
function clearSession(){localStorage.removeItem("cbt_token");localStorage.removeItem("cbt_user");token=null;user=null;if(socket)socket.disconnect();renderApp();}
function renderApp(){
  hide("examView");
  if(!token||!user){show("authView");hide("dashboard");hide("logoutBtn");return;}
  hide("authView");show("dashboard");show("logoutBtn");
  $("welcomeTitle").textContent=`Welcome, ${user.username}`;
  $("welcomeSub").textContent=user.role==="admin"?"Manage examinations, questions and student performance.":"Choose an examination and test what you know.";
  $("rolePill").textContent=user.role==="admin"?"TEACHER / ADMIN":"STUDENT";
  if(user.role==="admin"){show("adminPanel");hide("studentPanel");}
  else{hide("adminPanel");show("studentPanel");}
  connectChat(); refreshDashboard();
}
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{authMode=b.dataset.tab;document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x===b));$("authSubmit").textContent=authMode==="login"?"Log in":"Create student account";});
$("authForm").onsubmit=async e=>{e.preventDefault();msg("authError","");try{const d=await api(authMode==="login"?"/api/login":"/api/register",{method:"POST",body:JSON.stringify({username:$("username").value,password:$("password").value})});setSession(d);}catch(err){msg("authError",err.message);}};
$("logoutBtn").onclick=clearSession;
$("themeBtn").onclick=()=>{document.documentElement.classList.toggle("light");localStorage.setItem("cbt_theme",document.documentElement.classList.contains("light")?"light":"dark");};
if(localStorage.getItem("cbt_theme")==="light")document.documentElement.classList.add("light");
$("accessMode").onchange=()=>{$("examPasswordWrap").classList.toggle("hidden",$("accessMode").value!=="restricted");};

async function refreshDashboard(){
  try{
    const exams=await api("/api/exams");
    if(user.role==="admin"){
      $("questionExam").innerHTML=exams.map(e=>`<option value="${e.id}">${escapeHtml(e.title)}</option>`).join("");
      $("examList").innerHTML=exams.length?exams.map(e=>`<div class="exam-row"><div><b>${escapeHtml(e.title)}</b><div class="small">${e.duration_minutes} min · ${e.access_mode} access · ${e.published?"Published":"Hidden"}</div>${e.access_mode==="restricted"?`<div class="small">Access code: <b>${escapeHtml(e.access_code||"")}</b></div>`:""}</div><button class="ghost" onclick="togglePublish(${e.id},${!e.published})">${e.published?"Unpublish":"Publish"}</button></div>`).join(""):"<p class='muted'>No examinations yet. Create your first exam above.</p>";
      const results=await api("/api/results");
      $("resultsList").innerHTML=results.length?results.map(r=>`<div class="result-row"><div><b>${escapeHtml(r.username)}</b><div class="small">${escapeHtml(r.exam_title)} · ${new Date(r.submitted_at+"Z").toLocaleString()}</div></div><b>${r.score} / ${r.total} (${Math.round(r.score/r.total*100)}%)</b></div>`).join(""):"<p class='muted'>Student submissions will appear here.</p>";
    }else{
      $("studentExamList").innerHTML=exams.length?exams.map(e=>`<div class="exam-row"><div><b>${escapeHtml(e.title)}</b><div class="small">${e.duration_minutes} minutes · ${e.access_mode==="open"?"Open access":"Access code required"}</div></div><button class="primary" onclick="startExam(${e.id},'${escapeHtml(e.title).replace(/'/g,"&#39;")}','${e.access_mode}')">Start exam</button></div>`).join(""):"<p class='muted'>There are no published examinations yet.</p>";
      const results=await api("/api/results");
      $("myResults").innerHTML=results.length?results.map(r=>`<div class="result-row"><b>${escapeHtml(r.exam_title)}</b><span>${r.score} / ${r.total}</span></div>`).join(""):"<p class='muted'>Your submitted results will appear here.</p>";
    }
  }catch(err){msg("globalError",err.message);}
}
window.togglePublish=async(id,published)=>{try{await api(`/api/exams/${id}/publish`,{method:"POST",body:JSON.stringify({published})});refreshDashboard();}catch(e){alert(e.message);}};
$("refreshBtn").onclick=refreshDashboard;

$("examForm").onsubmit=async e=>{e.preventDefault();msg("examNotice","Creating...");try{
  const d=await api("/api/exams",{method:"POST",body:JSON.stringify({title:$("examTitle").value,instructions:$("examInstructions").value,duration_minutes:Number($("examDuration").value),marks_per_question:Number($("examMarks").value),access_mode:$("accessMode").value,access_password:$("examPassword").value,show_result:$("showResult").checked})});
  msg("examNotice",`Exam created.${d.access_code?` Student access code: ${d.access_code} (share the password separately).`:""}`);
  $("examForm").reset();$("examDuration").value=30;$("examMarks").value=1;$("showResult").checked=true;$("examPasswordWrap").classList.add("hidden");refreshDashboard();
}catch(err){msg("examNotice",err.message);}};
$("questionForm").onsubmit=async e=>{e.preventDefault();msg("questionNotice","Saving...");try{
  const options=[0,1,2,3].map(i=>$("opt"+i).value);
  await api(`/api/exams/${$("questionExam").value}/questions`,{method:"POST",body:JSON.stringify({body:$("questionBody").value,options,correct_index:Number($("correctIndex").value),explanation:$("explanation").value})});
  msg("questionNotice","Question saved successfully.");$("questionForm").reset();
}catch(err){msg("questionNotice",err.message);}};

window.startExam=async(id,title,mode)=>{
  try{
    let access_code="",access_password="";
    if(mode==="restricted"){access_code=prompt("Enter the examination access code:")||"";access_password=prompt("Enter the examination password:")||"";}
    const data=await api(`/api/exams/${id}/access`,{method:"POST",body:JSON.stringify({access_code,access_password})});
    activeExam={...data.exam,questions:data.questions};answers={};currentQuestion=0;
    hide("dashboard");show("examView");$("takingTitle").textContent=activeExam.title;$("takingInstructions").textContent=activeExam.instructions;
    secondsLeft=activeExam.duration_minutes*60;renderQuestion();renderNav();startTimer();
  }catch(err){alert(err.message);}
};
function startTimer(){clearInterval(timerInterval);updateTimer();timerInterval=setInterval(()=>{secondsLeft--;updateTimer();if(secondsLeft<=0){clearInterval(timerInterval);submitExam(true);}},1000);}
function updateTimer(){const m=Math.floor(Math.max(0,secondsLeft)/60),s=Math.max(0,secondsLeft)%60;$("timer").textContent=`${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;if(secondsLeft<60)$("timer").style.color="var(--danger)";}
function renderQuestion(){
  const q=activeExam.questions[currentQuestion],selected=answers[q.id];
  $("questionCount").textContent=`Question ${currentQuestion+1} of ${activeExam.questions.length}`;
  $("answeredCount").textContent=`${Object.keys(answers).length} answered`;
  $("progressFill").style.width=`${Object.keys(answers).length/activeExam.questions.length*100}%`;
  $("questionArea").innerHTML=`<h2 class="question-text">${escapeHtml(q.body)}</h2>${q.options.map((o,i)=>`<label class="answer-option ${selected===i?"selected":""}"><input type="radio" name="answer" value="${i}" ${selected===i?"checked":""}><span><b>${"ABCDE"[i]}.</b> ${escapeHtml(o)}</span></label>`).join("")}`;
  document.querySelectorAll('input[name="answer"]').forEach(r=>r.onchange=()=>{answers[q.id]=Number(r.value);renderQuestion();renderNav();});
  $("prevBtn").disabled=currentQuestion===0;$("nextBtn").disabled=currentQuestion===activeExam.questions.length-1;
}
function renderNav(){$("questionNav").innerHTML=activeExam.questions.map((q,i)=>`<button class="${answers[q.id]!==undefined?"done":""} ${i===currentQuestion?"current":""}" onclick="goQuestion(${i})">${i+1}</button>`).join("");}
window.goQuestion=i=>{currentQuestion=i;renderQuestion();renderNav();};
$("prevBtn").onclick=()=>{if(currentQuestion>0){currentQuestion--;renderQuestion();renderNav();}};
$("nextBtn").onclick=()=>{if(currentQuestion<activeExam.questions.length-1){currentQuestion++;renderQuestion();renderNav();}};
$("submitExamBtn").onclick=()=>submitExam(false);
async function submitExam(auto){
  if(!activeExam)return;
  if(!auto&&!confirm("Submit this examination now? You cannot change your answers afterwards."))return;
  clearInterval(timerInterval);
  try{
    const d=await api(`/api/exams/${activeExam.id}/submit`,{method:"POST",body:JSON.stringify({answers})});
    activeExam=null;hide("examView");show("dashboard");
    alert(auto?"Time is up. Your examination has been submitted.":d.result_visible?`Submitted! Your score is ${d.score} / ${d.total} (${d.percentage}%).`:"Your examination was submitted successfully. Your teacher will release the result.");
    refreshDashboard();
  }catch(err){alert(err.message);show("dashboard");hide("examView");activeExam=null;refreshDashboard();}
}

function connectChat(){
  if(socket)socket.disconnect();
  socket=io({auth:{token}});
  socket.on("connect",()=>socket.emit("chat:history"));
  socket.on("chat:history",items=>{$("chatMessages").innerHTML="";items.forEach(addMessage);});
  socket.on("chat:message",addMessage);
}
function addMessage(m){
  const div=document.createElement("div");div.className="chat-message";
  const b=document.createElement("b");b.textContent=m.username;
  const time=document.createElement("time");time.textContent=new Date(m.created_at+"Z").toLocaleTimeString();
  const span=document.createElement("span");span.textContent=" "+m.body;
  div.append(b,time,span);$("chatMessages").append(div);$("chatMessages").scrollTop=$("chatMessages").scrollHeight;
}
$("chatForm").onsubmit=e=>{e.preventDefault();if(socket?.connected){socket.emit("chat:send",$("chatInput").value);$("chatInput").value="";}};
if(token&&user)renderApp();
