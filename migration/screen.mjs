import {FROM, TO, OLD, LOCK, inspect, install, snapshot, startFresh} from './transfer.mjs';
import {validSave} from './guards.mjs';

const source=FROM+OLD+'move/', target=TO+'/move/';
const status=document.querySelector('#state'), action=document.querySelector('#action'), link=document.querySelector('#link');
const show=message=>{status.textContent=message;};
const go=(url,title)=>{link.href=url;link.textContent=title;link.hidden=false;};
const button=(title,handler)=>{
  action.textContent=title;action.hidden=false;
  action.onclick=e=>{if(e.isTrusted)handler();};
};
const errors={
  empty:'引き継げるセーブ本体が見つかりません。元のゲームを遊んだブラウザで開いてください。',
  invalid:'データを確認できません。元のゲームで保存状態や復旧記録を確認してください。',
  changed:'元のセーブが更新されたため中止しました。ゲームを閉じてからやり直してください。',
  existing:'移転先に保存済みのデータがあります。上書きしていません。',
  waiting:'完了を確認できませんでした。新しい画面の状態を確認してください。元のデータは残っています。',
  blocked:'新しい画面を開けません。ポップアップを許可してからやり直してください。',
  partial:'前回の引き継ぎが途中で止まりました。元の画面から同じセーブで再試行してください。'
};
const explain=key=>show(errors[key]||'保存できませんでした。ブラウザの保存設定と空き容量を確認して、もう一度お試しください。');
const read=()=>snapshot(localStorage,validSave);
const waitMs=30000;
function sender(){
  go(FROM+OLD+'?legacy=1','元のゲームに戻る');
  read();
  show('2つの枠のセーブ、プロフィール、バックアップ、ゲーム設定を新しいサイトにコピーします。\n\n先に他のゲーム画面を閉じてください。移転先は fools-code.pages.dev です。');
  button('新しい画面に引き継ぐ',()=>{
    action.disabled=true;
    let popup,channel,packet,approved=false,finished=false;
    const timer=setTimeout(()=>finish('waiting'),waitMs);
    function finish(outcome){
      if(finished)return;
      finished=true;clearTimeout(timer);window.removeEventListener('message',ready);
      channel?.port1.close();packet=null;
      if(outcome==='imported'){
        action.hidden=true;
        show('引き継ぎが完了しました。今後は新しいサイトで遊んでください。元の画面での変更は同期されません。');
        go(TO+'/','新しいゲームを開く');
      }else{explain(outcome);action.disabled=false;}
    }
    function ready(e){
      if(!popup||e.origin!==TO||e.source!==popup||e.data!=='fc:ready:1'||channel)return;
      try{
        packet=read();channel=new MessageChannel();
        channel.port1.onmessage=({data})=>{
          if(data==='check'&&!approved){
            try{approved=JSON.stringify(read())===JSON.stringify(packet);}catch{approved=false;}
            channel.port1.postMessage(approved?'commit':'cancel');
            if(!approved)finish('changed');
          }else if(data==='imported'&&approved)finish('imported');
          else if(['existing','failed','waiting'].includes(data))finish(data);
        };
        popup.postMessage({type:'fc:offer:1',packet},TO,[channel.port2]);
      }catch(error){finish(error.message);}
    }
    window.addEventListener('message',ready);
    show('新しい画面で確認しています。完了するまで両方の画面を開いたままにしてください。');
    try{popup=window.open(target,'_blank');if(!popup)finish('blocked');}
    catch{finish('blocked');}
  });
}
function receiver(){
  const opener=window.opener;
  const state=inspect(localStorage);
  go(source,'元のサイトから引き継ぐ');
  if(!opener){
    if(state==='active'){show('このブラウザではゲームを開始済みです。');go(TO+'/','ゲームを開く');return;}
    if(state==='existing'){explain('existing');return;}
    if(state==='pending'){explain('partial');return;}
    show('以前遊んだことがある方は「元のサイトから引き継ぐ」を選んでください。先に新しく始めると、自動では引き継げなくなります。');
    button('初めて遊ぶ',async()=>{
      if(!confirm('新しいセーブで始めますか？ このあと自動引き継ぎはできません。'))return;
      try{
        await navigator.locks.request(LOCK,()=>startFresh(localStorage));
        location.replace('/');
      }catch(error){explain(error.message);}
    });
    return;
  }
  show('元の画面と接続しています…');
  const timer=setTimeout(()=>{
    window.removeEventListener('message',offer);explain('waiting');
  },waitMs);
  async function offer(e){
    if(e.origin!==FROM||e.source!==opener||e.data?.type!=='fc:offer:1'||e.ports.length!==1)return;
    clearTimeout(timer);window.removeEventListener('message',offer);
    const port=e.ports[0];
    try{
      await navigator.locks.request(LOCK,{ifAvailable:true},async lock=>{
        if(!lock)throw Error('existing');
        if(inspect(localStorage)==='active')throw Error('existing');
        await install(localStorage,e.data.packet,validSave,()=>new Promise(resolve=>{
          const deadline=setTimeout(()=>resolve(false),8000);
          port.onmessage=({data})=>{clearTimeout(deadline);resolve(data==='commit'&&!opener.closed);};
          port.postMessage('check');
        }));
      });
      show('引き継ぎが完了しました。ゲームを開きます。');
      port.postMessage('imported');window.opener=null;
      go(TO+'/','ゲームを開く');
      location.replace('/');
    }catch(error){
      explain(error.message);port.postMessage(error.message==='existing'?'existing':'failed');
      if(inspect(localStorage)==='active')go(TO+'/','移転先のゲームを開く');
    }finally{port.close();}
  }
  window.addEventListener('message',offer);
  opener.postMessage('fc:ready:1',FROM);
}
try{
  if(top!==window||!navigator.locks||!window.isSecureContext)throw Error('unavailable');
  if(location.href===source)sender();
  else if(location.href===target)receiver();
  else show('このアドレスでは引き継ぎを行いません。');
}catch(error){explain(error.message);}
