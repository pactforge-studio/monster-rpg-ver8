// This function is inlined in the startup page at assembly time. The title is
// interactive before any game code can create a profile or rotate a backup.
export function firstVisit(lockName,marker){
  const template=document.getElementById('fcDeferred');
  if(!template)return;
  const title=document.getElementById('titleScreen');
  const link=document.getElementById('fcTransfer');
  link.hidden=false;
  const art=document.getElementById('titleMonster');
  art.src='images/monsters/elna_beginner_20261004.webp';
  art.alt='初級剣士エルナ';art.hidden=false;
  document.getElementById('titleBg').style.backgroundImage='url(images/maps/grassland_battle_v1.webp)';
  let guide=title.querySelector('.title-instruction');
  if(!guide){
    guide=document.createElement('span');
    guide.style.cssText='color:white;font-weight:bold';
    title.querySelector('.title-touch').before(guide);
    guide.textContent='タップして音を再生・もう一度で開始';
  }
  let heard=false,busy=false;
  async function activate(event){
    if(busy)return;
    if(event.type==='keydown'){
      if(!['Enter',' '].includes(event.key))return;
      event.preventDefault();
      if(event.repeat)return;
    }
    if(!heard){
      heard=true;
      title.setAttribute('aria-label','ゲームを開始');
      guide.textContent='もう一度タップして開始';
      if(event.isTrusted)window.GameAudio?.unlock();
      return;
    }
    busy=true;
    link.hidden=true;
    guide.textContent='準備中…';
    try{
      await navigator.locks.request(lockName,()=>{
        // A transfer or another tab may have won the race while the title was open.
        if(localStorage.length!==0)throw Error('occupied');
        localStorage.setItem(marker,'new');
        if(localStorage.getItem(marker)!=='new')throw Error('storage');
      });
    }catch{
      guide.textContent='保存状態を確認してください';
      link.hidden=false;busy=false;
      return;
    }
    // Ordered classic scripts download in parallel. Do not run the inline
    // gacha initializer before its dependencies, or unlock audio twice.
    const scripts=[...template.content.querySelectorAll('script')];
    scripts.forEach(s=>s.remove());
    template.replaceWith(template.content);
    let previous;
    const jobs=[];
    for(const source of scripts){
      if(!source.src){
        previous.addEventListener('load',()=>window.initGachaUI(),{once:true});
        continue;
      }
      if(source.getAttribute('src').startsWith('js/game-audio.js?'))continue;
      const script=document.createElement('script');
      script.async=false;
      script.src=source.src;
      jobs.push(new Promise((resolve,reject)=>{script.onload=resolve;script.onerror=reject;}));
      document.body.append(script);
      previous=script;
    }
    try{
      await Promise.all(jobs);
      window.startFromTitle();
    }catch{
      guide.textContent='読み込めませんでした。再読み込みしてください';
    }
  }
  title.addEventListener('click',activate);
  title.addEventListener('keydown',activate);
}
