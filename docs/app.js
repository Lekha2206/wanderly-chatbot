const $ = id => document.getElementById(id);
let history = [];
let busy = false;
let serverReady = false;
// If opened with VS Code Live Server (port 5500/5501) or as a file, talk to the backend on port 3000
// Backend address: set window.WANDERLY_API in config.js when the page is hosted on GitHub Pages
const API=(window.WANDERLY_API||"").replace(/\/+$/,"")||((["5500","5501"].includes(location.port)||location.protocol==="file:")?"http://localhost:3000":"");
let checking=true;
function esc(s){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}
function inline(s){return esc(s).replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>").replace(/\*(.+?)\*/g,"<em>$1</em>")}
function md(text){
  let out="",list=null;
  const close=()=>{if(list){out+=`</${list}>`;list=null}};
  for(const raw of text.split("\n")){
    const l=raw.trim();
    let m;
    if(!l){close();continue}
    if((m=l.match(/^#{1,4}\s+(.*)/))){close();out+=`<h4>${inline(m[1])}</h4>`}
    else if((m=l.match(/^[-*•]\s+(.*)/))){if(list!=="ul"){close();out+="<ul>";list="ul"}out+=`<li>${inline(m[1])}</li>`}
    else if((m=l.match(/^\d+[.)]\s+(.*)/))){if(list!=="ol"){close();out+="<ol>";list="ol"}out+=`<li>${inline(m[1])}</li>`}
    else{close();out+=`<p>${inline(l)}</p>`}
  }
  close();return out;
}
function add(role,html,cls=""){
  const d=document.createElement("div");
  d.className=`msg ${role} ${cls}`;
  d.innerHTML=html;
  $("messages").appendChild(d);
  $("messages").scrollTop=$("messages").scrollHeight;
  return d;
}
function welcome(){
  history=[];$("messages").innerHTML="";
  add("bot","<p>Hi, I'm Wanderly. Tell me where you want to go, how long you have and your budget, and I'll help plan the trip.</p>");
}

const DEMO = [
 [/jaipur/,"### Jaipur in 3 days\n- **Day 1:** Amber Fort, Jal Mahal, Hawa Mahal\n- **Day 2:** City Palace, Jantar Mantar, Johari Bazaar shopping\n- **Day 3:** Nahargarh Fort sunrise, Albert Hall Museum\n\nBudget tip: use auto-rickshaws and eat at local thalis. Best season is October to March."],
 [/kerala/,"### Kerala highlights\n- **Munnar:** tea gardens and cool hills\n- **Alleppey:** houseboat on the backwaters\n- **Kochi:** Fort Kochi, Chinese fishing nets\n\nBest time: October to March. Monsoon (June to August) suits Ayurveda retreats."],
 [/paris/,"### 5 days in Paris\n- **Day 1:** Eiffel Tower, Seine cruise\n- **Day 2:** Louvre and Tuileries\n- **Day 3:** Montmartre and Sacré-Cœur\n- **Day 4:** Versailles day trip\n- **Day 5:** Le Marais, Notre-Dame area, cafés"],
 [/himalaya|pack/,"### Packing for the Himalayas in winter\n- Thermal base layers and a down jacket\n- Waterproof boots, wool socks, gloves and cap\n- Sunscreen, sunglasses, lip balm\n- Power bank, first-aid kit, altitude sickness tablets (ask a doctor)"],
 [/mysuru|mysore|food/,"### Food in Mysuru\n- **Mysore Pak** (the original sweet)\n- **Masala dosa** and idli-vada at local tiffin rooms\n- **Filter coffee** and Mylari dosa\n\nVisit Devaraja Market for fruit, flowers and snacks."]
];
function demoReply(q){
  const t=q.toLowerCase();
  for(const [re,a] of DEMO) if(re.test(t)) return a+"\n\n*Demo mode: the server has no API key yet.*";
  return "I'm in offline demo mode, so I only know a few sample topics (Jaipur, Kerala, Paris, Himalayas, Mysuru food). Add your key to the server `.env` file to ask about any destination.";
}


function status(){$("status").textContent=checking?"Connecting to server (can take up to a minute)...":serverReady?"Connected: AI mode":"Offline demo mode (server has no API key)"}
async function post(url,payload){
  const r=await fetch(API+url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok){const e=new Error(data.error||("Request failed ("+r.status+")"));e.busy=!!data.busy;throw e}
  return data;
}
const aiReply=()=>post("/api/chat",{messages:history,context:ctx}).then(d=>d.reply);

// ---- traveller context (contextual prompting) ----
let ctx=null;
try{ctx=JSON.parse(localStorage.getItem("wctx")||"null")}catch(e){}
function renderCtx(){
  const box=$("ctx");
  if(!ctx||!ctx.destination){box.hidden=true;return}
  const bits=[ctx.destination,ctx.days?ctx.days+" days":"",ctx.month,ctx.budget].filter(Boolean);
  $("ctxText").textContent="Trip context: "+bits.join(" · ");
  box.hidden=false;
}
function saveCtx(c){ctx=c;try{c?localStorage.setItem("wctx",JSON.stringify(c)):localStorage.removeItem("wctx")}catch(e){}renderCtx()}

function failBubble(wait,e){
  wait.className="msg bot err";
  wait.innerHTML="<p><strong>Couldn't get a reply.</strong> "+esc(e.message)+"</p><p>"+(e.busy?"The model is busy. Wait a few seconds and try again.":"Check that the server is running and the API key is set.")+"</p>";
}
async function send(text){
  text=text.trim();
  if(!text||busy) return;
  busy=true;$("send").disabled=true;
  add("user",esc(text));
  history.push({role:"user",content:text});
  $("input").value="";$("input").style.height="auto";
  const wait=add("bot",'<span class="dots"><span></span><span></span><span></span></span>');
  try{
    let reply;
    if(checking) await ready;
    if(serverReady) reply=await aiReply();
    else {await new Promise(r=>setTimeout(r,700));reply=demoReply(text)}
    history.push({role:"assistant",content:reply});
    wait.innerHTML=md(reply);
  }catch(e){history.pop();failBubble(wait,e)}
  busy=false;$("send").disabled=false;
  $("messages").scrollTop=$("messages").scrollHeight;
  $("input").focus();
}

// ---- Plan my trip: 3-step prompt chain on the server ----
async function plan(pref){
  if(busy) return;
  busy=true;$("send").disabled=true;
  const summary="Plan my trip: "+pref.destination+", "+pref.days+" days"+(pref.month?" in "+pref.month:"")+", "+pref.budget+" budget"+(pref.interests.length?", interests: "+pref.interests.join(", "):"")+".";
  add("user",esc(summary));
  const wait=add("bot",'<p>Building your plan in 3 steps: understanding your needs, drafting, then reviewing. This takes about 20 to 40 seconds.</p><span class="dots"><span></span><span></span><span></span></span>');
  try{
    if(checking) await ready;
    if(!serverReady) throw new Error("Trip planning needs the AI server key. Add GEMINI_API_KEY to .env and restart.");
    const d=await post("/api/plan",{preferences:pref});
    history.push({role:"user",content:summary},{role:"assistant",content:d.reply});
    const prof=d.chain&&d.chain.profile?esc(JSON.stringify(d.chain.profile,null,2)):"";
    wait.innerHTML=md(d.reply)+(prof?'<details class="chain"><summary>How this plan was built (prompt chain)</summary><p><strong>Step 1:</strong> your inputs were converted into a structured profile. <strong>Step 2:</strong> an itinerary was drafted from it. <strong>Step 3:</strong> a reviewer checked it against a checklist and fixed problems.</p><pre>'+prof+'</pre></details>':"");
  }catch(e){failBubble(wait,e)}
  busy=false;$("send").disabled=false;
  $("messages").scrollTop=$("messages").scrollHeight;
}

$("form").addEventListener("submit",e=>{e.preventDefault();send($("input").value)});
$("input").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send($("input").value)}});
$("input").addEventListener("input",e=>{e.target.style.height="auto";e.target.style.height=e.target.scrollHeight+"px"});
document.querySelectorAll(".chip").forEach(c=>c.addEventListener("click",()=>{$("rail").classList.remove("open");send(c.dataset.q)}));
$("clearChat").onclick=welcome;
$("menu").onclick=()=>$("rail").classList.toggle("open");
const openDlg=d=>d.showModal?d.showModal():d.setAttribute("open","");
const closeDlg=d=>d.close?d.close():d.removeAttribute("open");
$("openPlan").onclick=()=>{$("rail").classList.remove("open");openDlg($("planDlg"))};
$("planCancel").onclick=()=>closeDlg($("planDlg"));
$("ctxClear").onclick=()=>saveCtx(null);
$("planForm").addEventListener("submit",e=>{
  e.preventDefault();
  const pref={
    destination:$("pDest").value.trim(),
    days:parseInt($("pDays").value,10)||3,
    month:$("pMonth").value.trim(),
    budget:$("pBudget").value,
    travelers:$("pTrav").value.trim(),
    interests:[...document.querySelectorAll("#planForm .chk input:checked")].map(i=>i.value)
  };
  if(!pref.destination) return;
  closeDlg($("planDlg"));
  saveCtx(pref);
  plan(pref);
});
welcome();status();renderCtx();
const ready=fetch(API+"/api/health").then(r=>r.json()).then(d=>{serverReady=!!d.configured}).catch(()=>{}).finally(()=>{checking=false;status()});
