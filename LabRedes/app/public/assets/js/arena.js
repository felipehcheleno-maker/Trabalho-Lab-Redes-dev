const $ = (id) => document.getElementById(id);
const api = '';
const msg = (text, bad=false) => { const box=$('auth-message'); box.textContent=text; box.style.color=bad?'#fb7185':'#5eead4'; };
const secured = () => ({ Authorization: 'Bearer ' + session.token });

const session = {
  token: localStorage.getItem('arenaToken') || '',
  nickname: localStorage.getItem('arenaNick') || '',
  boot(){
    document.querySelectorAll('.switch').forEach(btn=>btn.addEventListener('click',()=>this.form(btn.dataset.auth)));
    document.querySelectorAll('.nav-btn').forEach(btn=>btn.addEventListener('click',()=>screens.open(btn.dataset.screen)));
    if(this.token) this.openApp();
  },
  form(kind){
    document.querySelectorAll('.switch').forEach(b=>b.classList.toggle('active',b.dataset.auth===kind));
    $('login-form').classList.toggle('hidden',kind!=='login');
    $('signup-form').classList.toggle('hidden',kind!=='signup');
  },
  async signup(){
    const body={nickname:$('signup-nick').value.trim(),email:$('signup-email').value.trim(),password:$('signup-pass').value};
    const res=await fetch(api+'/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json();
    msg(data.error || 'Player criado. Agora entre na arena.', !!data.error);
  },
  async login(){
    const body={nickname:$('login-nick').value.trim(),password:$('login-pass').value};
    const res=await fetch(api+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json();
    if(data.error) return msg(data.error,true);
    this.token=data.token; this.nickname=data.nickname || body.nickname;
    localStorage.setItem('arenaToken',this.token); localStorage.setItem('arenaNick',this.nickname);
    this.openApp();
  },
  openApp(){
    $('login-card').classList.add('hidden'); $('app-area').classList.remove('hidden'); $('main-menu').classList.remove('hidden'); $('logout-btn').classList.remove('hidden');
    $('player-name').textContent=this.nickname; screens.open('catalog');
  },
  close(){ localStorage.removeItem('arenaToken'); localStorage.removeItem('arenaNick'); location.reload(); }
};

const screens = {
  open(name){
    document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active',b.dataset.screen===name));
    ['catalog','players','ops'].forEach(s=>$(s+'-screen').classList.toggle('hidden',s!==name));
    if(name==='catalog') library.refresh();
    if(name==='players') players.load();
  }
};

const library = {
  async refresh(){ await this.summary(); await this.list(); },
  async summary(){
    const res=await fetch(api+'/library/summary',{headers:secured()}); const d=await res.json();
    $('kpi-games').textContent=d.total_games ?? '-'; $('kpi-notes').textContent=d.total_notes ?? '-'; $('kpi-playing').textContent=d.playing ?? '-'; $('kpi-favorites').textContent=d.favorites ?? '-';
  },
  async list(){
    const res=await fetch(api+'/library/games',{headers:secured()});
    if(res.status===401) return session.close();
    const rows=await res.json();
    $('games-table').innerHTML=rows.map(g=>`<tr>
      <td><button class="ghost" onclick="library.favorite(${g.id})">${g.favorite?'★':'☆'}</button></td>
      <td><strong>${g.title}</strong></td><td>${g.genre||'-'}</td><td>${g.platform||'-'}</td><td>${g.studio||'-'}</td><td>${g.status||'-'}</td>
      <td>${g.progress||0}%</td><td>${g.hours_played||0}h</td><td>${g.average_score} (${g.notes_count})</td>
      <td><button onclick="library.showNotes(${g.id})">⭐</button><button class="ghost" onclick="library.edit(${g.id})">Editar</button><button class="danger" onclick="library.remove(${g.id})">Excluir</button></td></tr>`).join('');
    $('note-game').innerHTML='<option value="">Escolha um jogo...</option>'+rows.map(g=>`<option value="${g.id}">${g.title}</option>`).join('');
  },
  payload(){return {title:$('game-title').value.trim(),genre:$('game-genre').value.trim(),platform:$('game-platform').value.trim(),studio:$('game-studio').value.trim(),release_year:parseInt($('game-year').value)||null,status:$('game-status').value,progress:parseInt($('game-progress').value)||0,hours_played:parseFloat($('game-hours').value)||0};},
  async addGame(){
    const body=this.payload(); if(!body.title) return alert('Título obrigatório');
    await fetch(api+'/library/games',{method:'POST',headers:{'Content-Type':'application/json',...secured()},body:JSON.stringify(body)});
    ['game-title','game-genre','game-platform','game-studio','game-year','game-progress','game-hours'].forEach(id=>$(id).value=''); this.refresh();
  },
  async edit(id){
    const res=await fetch(api+'/library/games/'+id,{headers:secured()}); const g=await res.json();
    const body={title:prompt('Título:',g.title),genre:prompt('Gênero:',g.genre||''),platform:prompt('Plataforma:',g.platform||''),studio:prompt('Estúdio:',g.studio||''),release_year:parseInt(prompt('Ano:',g.release_year||''))||null,status:prompt('Status:',g.status||'Na biblioteca'),progress:parseInt(prompt('Progresso %:',g.progress||0))||0,hours_played:parseFloat(prompt('Horas jogadas:',g.hours_played||0))||0,favorite:!!g.favorite};
    if(body.title===null) return;
    await fetch(api+'/library/games/'+id,{method:'PUT',headers:{'Content-Type':'application/json',...secured()},body:JSON.stringify(body)}); this.refresh();
  },
  async favorite(id){ await fetch(api+'/library/games/'+id+'/favorite',{method:'PATCH',headers:secured()}); this.refresh(); },
  async remove(id){ if(confirm('Remover este jogo da biblioteca?')){ await fetch(api+'/library/games/'+id,{method:'DELETE',headers:secured()}); this.refresh(); }},
  async addNote(){
    const gameId=$('note-game').value; if(!gameId) return alert('Escolha um jogo');
    const body={score:parseInt($('note-score').value),note:$('note-text').value.trim()};
    await fetch(api+`/library/games/${gameId}/notes`,{method:'POST',headers:{'Content-Type':'application/json',...secured()},body:JSON.stringify(body)});
    $('note-text').value=''; await this.refresh(); this.showNotes(gameId);
  },
  async showNotes(id){
    const res=await fetch(api+`/library/games/${id}/notes`,{headers:secured()}); const notes=await res.json();
    $('notes-feed').innerHTML=notes.length?notes.map(n=>`<div>⭐ ${n.score}/10 • ${n.note||'sem comentário'} <span class="muted">${new Date(n.created_at).toLocaleString('pt-BR')}</span></div>`).join(''):'Sem avaliações.';
  }
};

const players = {
  async load(){
    const res=await fetch(api+'/players',{headers:secured()}); const rows=await res.json();
    $('players-table').innerHTML=rows.map(p=>`<tr><td>${p.id}</td><td>${p.nickname}</td><td>${p.email||'-'}</td><td>${p.role}</td><td>${new Date(p.created_at).toLocaleString('pt-BR')}</td><td><button class="ghost" onclick="players.edit(${p.id})">Editar</button><button class="danger" onclick="players.remove(${p.id})">Excluir</button></td></tr>`).join('');
  },
  async create(){
    const body={nickname:$('new-player-nick').value.trim(),email:$('new-player-email').value.trim(),password:'123456'};
    const res=await fetch(api+'/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const data=await res.json();
    if(data.error) alert(data.error); $('new-player-nick').value=''; $('new-player-email').value=''; this.load();
  },
  async edit(id){ const email=prompt('Novo e-mail:'); if(email===null) return; await fetch(api+'/players/'+id,{method:'PATCH',headers:{'Content-Type':'application/json',...secured()},body:JSON.stringify({email})}); this.load(); },
  async remove(id){ if(confirm('Excluir player?')){ await fetch(api+'/players/'+id,{method:'DELETE',headers:secured()}); this.load(); }}
};

const incidents = {
  async run(kind){
    const feed=$('incident-feed'); const line=document.createElement('div'); line.innerHTML=`→ /incidents/${kind}`; feed.prepend(line);
    const start=Date.now(); const res=await fetch(api+'/incidents/'+kind); const ms=Date.now()-start;
    line.innerHTML=`<span class="${res.ok?'ok':'bad'}">HTTP ${res.status}</span> /incidents/${kind} • ${ms}ms`;
  }
};

const ops = { async check(){ const res=await fetch(api+'/health'); const data=await res.json(); $('health-feed').innerHTML=`status=${data.status}<br>app=${data.app}<br>mode=${data.mode}`; } };
async function health(){try{const r=await fetch(api+'/health');$('status-dot').classList.toggle('offline',!r.ok);$('status-text').textContent=r.ok?'arena online':'arena com falha';}catch{$('status-dot').classList.add('offline');$('status-text').textContent='offline';}}
health(); session.boot();
