(()=>{"use strict";
const $=s=>document.querySelector(s), mount=$("#gameMount"),title=$("#gameTitle"),label=$("#gameLabel");
let active="memory",cleanup=()=>{};
const games={
 memory:{title:"حديقة الذاكرة",label:"MEMORY GARDEN",start(){
 const icons=["🌸","🏮","🦢","🌙","🍃","🪷","⛩️","🦋"];let deck=[...icons,...icons].sort(()=>Math.random()-.5),first=null,lock=false,moves=0,matches=0;
 mount.innerHTML='<div class="memory-meta"><span>الحركات: <b id="moves">0</b></span><span>الأزواج: <b id="pairs">0 / 8</b></span></div><div class="memory-grid">'+deck.map((x,i)=>'<button class="memory-card" data-i="'+i+'" aria-label="بطاقة مخفية"><span class="card-back">✿</span><span class="card-front">'+x+'</span></button>').join("")+'</div><p class="game-message" id="gameMessage">اكشف بطاقتين وابحث عن الرموز المتطابقة.</p>';
 const cards=[...mount.querySelectorAll(".memory-card")],msg=$("#gameMessage");
 cards.forEach(card=>card.addEventListener("click",()=>{if(lock||card.classList.contains("flipped")||card.classList.contains("matched"))return;card.classList.add("flipped");card.setAttribute("aria-label","بطاقة مكشوفة");if(!first){first=card;return}moves++;$("#moves").textContent=moves;const a=deck[+first.dataset.i],b=deck[+card.dataset.i];if(a===b){first.classList.add("matched");card.classList.add("matched");matches++;$("#pairs").textContent=matches+" / 8";first=null;if(matches===8)msg.textContent="رائع! أكملت الحديقة في "+moves+" حركة. ✨"}else{lock=true;const prev=first;first=null;setTimeout(()=>{prev.classList.remove("flipped");card.classList.remove("flipped");lock=false},750)}}));
 }},
 tiles:{title:"ترتيب الأحجار",label:"STONE PATH",start(){
 let nums;function shuffle(){nums=[1,2,3,4,5,6,7,8,0];do{nums.sort(()=>Math.random()-.5)}while(!solvable(nums)||nums.every((n,i)=>n===(i+1)%9))}
 function solvable(a){let inv=a.filter(Boolean).reduce((n,v,i)=>n+a.slice(i+1).filter(x=>x&&x<v).length,0);return inv%2===0}
 function draw(){mount.innerHTML='<div class="tiles-board">'+nums.map((n,i)=>'<button class="tile '+(!n?'blank':'')+'" data-i="'+i+'">'+(n||"")+'</button>').join("")+'</div><p class="game-message" id="gameMessage">حرّك الأحجار حتى تصبح بالترتيب الصحيح.</p>';mount.querySelectorAll(".tile").forEach(b=>b.addEventListener("click",()=>{let i=+b.dataset.i,z=nums.indexOf(0);if([z-3,z+3,...(z%3?[z-1]:[]),...(z%3!==2?[z+1]:[])].includes(i)){[nums[z],nums[i]]=[nums[i],nums[z]];draw();if(nums.every((n,i)=>n===(i+1)%9))$("#gameMessage").textContent="أحسنت! اكتمل المسار. ✨"}}))}
 shuffle();draw();
 }},
 reaction:{title:"وميض الساكورا",label:"SAKURA REFLEX",start(){
 mount.innerHTML='<div class="reaction-box"><div class="reaction-orb" id="reactionOrb">✿</div><p id="reactionText">اضغط «ابدأ» وانتظر الوميض.</p><button class="reaction-start" id="reactionStart">ابدأ التحدي</button><small id="reactionScore">أفضل نتيجة: —</small></div>';
 let waiting=false,started=0,timer=null,best=Infinity;const orb=$("#reactionOrb"),txt=$("#reactionText"),btn=$("#reactionStart"),score=$("#reactionScore");
 btn.addEventListener("click",()=>{if(waiting){clearTimeout(timer);waiting=false;txt.textContent="تسرّعت! حاول مرة أخرى.";btn.textContent="حاول مجددًا";orb.classList.remove("ready");return}waiting=true;btn.disabled=true;btn.textContent="انتظر الوميض…";txt.textContent="ركز…";timer=setTimeout(()=>{started=performance.now();orb.classList.add("ready");txt.textContent="الآن! اضغط على الزهرة";btn.disabled=false;btn.textContent="اضغط الآن"},1200+Math.random()*2400)});
 orb.addEventListener("click",()=>{if(!waiting||!orb.classList.contains("ready"))return;let ms=Math.round(performance.now()-started);waiting=false;orb.classList.remove("ready");txt.textContent="زمن استجابتك: "+ms+" مللي ثانية";best=Math.min(best,ms);score.textContent="أفضل نتيجة: "+best+" ms";btn.disabled=false;btn.textContent="جولة جديدة"});
 cleanup=()=>clearTimeout(timer);
 }}
};
function launch(id){cleanup();cleanup=()=>{};active=id;const g=games[id];title.textContent=g.title;label.textContent=g.label;g.start();document.querySelectorAll(".game-card").forEach(b=>b.classList.toggle("selected",b.dataset.game===id))}
document.querySelectorAll(".game-card").forEach(b=>b.addEventListener("click",()=>launch(b.dataset.game)));
$("#restartGame").addEventListener("click",()=>launch(active));launch("memory");
})();