const $ = s => document.querySelector(s);
const glyph = {K:'♔',Q:'♕',R:'♖',B:'♗',N:'♘',P:'♙',k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟'};
let chosenColor='white', latest=null, polling=true, refreshPending=false;
const boardEl=$('#board');
function renderBoard(s){
  boardEl.replaceChildren();
  const last=s.lastMove;
  s.board.forEach((row,r)=>row.forEach((piece,c)=>{
    const square=document.createElement('div'), file='abcdefgh'[c], rank=8-r, name=file+rank;
    square.className='square '+((r+c)%2?'dark':'light'); square.dataset.square=name; square.setAttribute('role','gridcell');
    if(last&&(last.from===name||last.to===name))square.classList.add('last');
    if(s.check&&piece&&piece.toLowerCase()==='k'&&((s.turn==='white')===(piece===piece.toUpperCase())))square.classList.add('check');
    if(piece){const p=document.createElement('span');p.className='piece '+(piece===piece.toUpperCase()?'white':'black');p.textContent=glyph[piece];square.append(p)}
    boardEl.append(square);
  }));
}
function renderMoves(history){
  const el=$('#move-list');el.replaceChildren();
  if(!history.length){el.innerHTML='<div class="empty-moves"><span>♟</span><strong>The board is set.</strong><p>Start the match and watch the engines think.</p></div>';$('#move-count').textContent='00 PLY';return}
  for(let i=0;i<history.length;i+=2){
    const row=document.createElement('div');row.className='move-row';const num=document.createElement('span');num.className='move-number';num.textContent=String(Math.floor(i/2)+1).padStart(2,'0')+'.';row.append(num);
    for(const ply of history.slice(i,i+2)){const cell=document.createElement('span');cell.className='move-cell';if(ply===history.at(-1))cell.classList.add('latest');cell.append(document.createTextNode(ply.san));const who=document.createElement('small');who.className='move-engine';who.textContent=ply.engine==='Bot'?'BOT':'SF';cell.append(who);row.append(cell)}
    if(history.length%2&&i===history.length-1){const blank=document.createElement('span');row.append(blank)}el.append(row);
  }
  $('#move-count').textContent=String(history.length).padStart(2,'0')+' PLY';el.scrollTop=el.scrollHeight;
}
function clock(sec){const m=Math.floor(sec/60),s=Math.floor(sec%60);return String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')}
function renderEval(s){
  const black=$('#eval-black'), score=$('#eval-score'), caption=$('#eval-caption');
  const rawCp=s.evalCp, rawMate=s.evalMate;
  const hasMate=rawMate!==null&&rawMate!==undefined&&Number.isFinite(Number(rawMate));
  const hasCp=rawCp!==null&&rawCp!==undefined&&Number.isFinite(Number(rawCp));
  if(s.status==='ready'||(!hasMate&&!hasCp)){black.style.width='50%';score.textContent='—';caption.textContent='NO ANALYSIS YET';return}
  const cp=hasMate?(Number(rawMate)>0?1000:-1000):Number(rawCp);
  const whiteShare=1/(1+Math.exp(-Math.max(-1000,Math.min(1000,cp))/350));
  black.style.width=(100-whiteShare*100)+'%';
  score.textContent=hasMate?(Number(rawMate)>0?`M${rawMate}`:`−M${Math.abs(Number(rawMate))}`):`${cp>0?'+':''}${(cp/100).toFixed(2)}`;
  caption.textContent=hasMate?(Number(rawMate)>0?'WHITE HAS FORCED MATE':'BLACK HAS FORCED MATE'):(Math.abs(cp)<25?'EVEN':`${cp>0?'WHITE':'BLACK'} ADVANTAGE`);
}
function renderMaterial(s){
  const value={p:1,n:3,b:3,r:5,q:9};let whiteCount=0,blackCount=0,whitePoints=0,blackPoints=0;
  for(const row of s.board||[])for(const piece of row){if(!piece)continue;const white=piece===piece.toUpperCase();if(white){whiteCount++;whitePoints+=value[piece.toLowerCase()]||0}else{blackCount++;blackPoints+=value[piece]||0}}
  $('#white-material').textContent=`${whitePoints} points`;
  $('#black-material').textContent=`${blackPoints} points`;
  $('#white-pieces').textContent=`${whiteCount} pieces`;
  $('#black-pieces').textContent=`${blackCount} pieces`;
  const diff=whitePoints-blackPoints;
  $('#material-edge').textContent=diff===0?'Even':`${diff>0?'White':'Black'} +${Math.abs(diff)}`;
}
function render(s){latest=s;renderBoard(s);renderMoves(s.history);const playing=s.status==='playing';const turn=s.fen.split(' ')[1]==='w'?'white':'black';
  $('#game-status').textContent=({ready:'READY TO PLAY',playing:'ENGINES IN MOTION',finished:'MATCH COMPLETE',stopped:'MATCH STOPPED',error:'ENGINE ERROR'})[s.status]||s.status.toUpperCase();
  $('#state-dot').className='state-dot '+(playing?'playing':s.status==='finished'?'finished':s.status==='error'?'error':'');$('#live-dot').style.background=playing?'var(--green)':'#899087';$('#top-status').textContent=playing?'LIVE MATCH':'LOCAL ARENA';
  $('#start-button').disabled=playing;$('#stop-button').disabled=!playing;$('#elapsed').textContent=clock(s.elapsed);$('#turn-label').textContent=playing?(turn==='white'?'White to move':'Black to move'):s.message;$('#turn-piece').textContent=turn==='white'?'♙':'♟';
  $('#fen-label').textContent=s.history.length?`${Math.ceil(s.history.length/2)} MOVE${s.history.length>2?'S':''} PLAYED`:'STARTING POSITION';
  const whiteBot=s.botColor==='white';const sfStrength=+s.stockfishElo>=3190?'FULL STRENGTH':`~${s.stockfishElo} ELO`;$('#white-name').textContent=whiteBot?'Claude JS Bot':'Stockfish';$('#black-name').textContent=whiteBot?'Stockfish':'Claude JS Bot';$('#white-caption').textContent=whiteBot?'WHITE PIECES':`WHITE PIECES · ${sfStrength}`;$('#black-caption').textContent=whiteBot?`BLACK PIECES · ${sfStrength}`:'BLACK PIECES';
  $('#white-card').classList.toggle('active',playing&&turn==='white');$('#black-card').classList.toggle('active',playing&&turn==='black');$('#white-thinking').title=playing&&turn==='white'?'Thinking':'';$('#black-thinking').title=playing&&turn==='black'?'Thinking':'';
  $('#error-banner').hidden=!s.error;$('#error-banner').textContent=s.error||'';
  renderEval(s);
  renderMaterial(s);
  if(playing)$('#turn-label').textContent=(turn==='white'?'White':'Black')+' to move · '+(turn===s.botColor?'Bot':'Stockfish');
}
async function api(path,body){const res=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await res.json();if(!res.ok)throw Error(data.error||'Request failed');return data}
function showError(message){$('#error-banner').hidden=false;$('#error-banner').textContent=message}
async function refresh(){if(refreshPending)return;refreshPending=true;try{render(await api('/api/state'))}catch(e){$('#error-banner').hidden=false;$('#error-banner').textContent='Could not reach the local game server.'}finally{refreshPending=false}}
$('#start-button').onclick=async()=>{try{const s=await api('/api/start',{botTime:+$('#bot-time').value,stockfishTime:+$('#sf-time').value,stockfishElo:+$('#sf-elo').value,botColor:chosenColor,stockfishPath:$('#sf-path').value});render(s)}catch(e){showError(e.message)}};
$('#stop-button').onclick=async()=>{try{render(await api('/api/stop',{}))}catch(e){showError(e.message)}}
$('#new-button').onclick=async()=>{try{render(await api('/api/new',{}))}catch(e){showError(e.message)}}
$('#color-choice').onclick=e=>{const b=e.target.closest('button[data-color]');if(!b)return;chosenColor=b.dataset.color;$('#color-choice').querySelectorAll('button').forEach(x=>x.classList.toggle('selected',x===b))};
for(const [id,out,suffix] of [['bot-time','bot-time-out','s'],['sf-time','sf-time-out','s'],['sf-elo','sf-elo-out','']])$('#'+id).oninput=e=>$('#'+out).textContent=(id==='sf-elo'?(+e.target.value>=3190?'Full':e.target.value):Number(e.target.value).toFixed(1))+suffix;
$('#settings-toggle').onclick=()=>{const body=$('#settings-body'),closed=body.hidden;body.hidden=!closed;$('#settings-toggle').textContent=closed?'−':'+'};
$('#help-button').onclick=()=>$('#modal').hidden=false;$('#modal-close').onclick=$('#modal-ok').onclick=()=>$('#modal').hidden=true;$('#modal').onclick=e=>{if(e.target.id==='modal')$('#modal').hidden=true};
refresh();setInterval(()=>{if(polling)refresh()},400);
