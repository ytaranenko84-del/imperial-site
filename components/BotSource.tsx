import Script from 'next/script'

/**
 * Мітка «звідки прийшов» на посиланнях у бот.
 *
 * Людина приходить на сайт за посиланням з міткою (SMS /ny, бот /nyb, Instagram /nyi…),
 * а в бот іде не одразу — спершу калькулятор, відділення тощо. Тому мітку кампанії
 * запам'ятовуємо при вході (на 14 днів), а при натисканні будь-якого посилання
 * на наш бот дописуємо ?start=<мітка>. Бот пише її в журнал подій (bot_events.payload),
 * і на робочому столі видно, скільки людей прийшло в бот з акції й з якого каналу.
 *
 * Мітки: ny_sms, ny_telegram, ny_instagram, ny_facebook, ny_kabinet (акція 2026),
 * <кампанія>_<джерело> для інших кампаній, web — прийшов без мітки.
 * Посилання, що вже мають start= (заявка, вхід співробітника), не чіпаємо.
 */
const CODE = `(function(){
  var K='botsrc', DAY=864e5;
  function clean(v){return String(v||'').toLowerCase().split('').filter(function(ch){return (ch>='a'&&ch<='z')||(ch>='0'&&ch<='9')}).join('').slice(0,16)}
  try{
    var q=new URLSearchParams(location.search), c=q.get('utm_campaign'), s=q.get('utm_source');
    if(c||s){
      var tg=(c==='ny2026'?'ny':clean(c)||'x')+'_'+(clean(s)||'x');
      localStorage.setItem(K, JSON.stringify({t:tg, at:Date.now()}));
    }
  }catch(e){}
  function tag(){
    try{
      var v=JSON.parse(localStorage.getItem(K)||'null');
      if(v&&v.t&&Date.now()-v.at<14*DAY) return v.t;
    }catch(e){}
    return 'web';
  }
  var BOTS={'/imperialzajavka_bot':1,'/imperialzajavka_bot/':1,'/topzajavka_bot':1,'/topzajavka_bot/':1};
  function fix(e){
    var a=e.target&&e.target.closest&&e.target.closest('a[href]');
    if(!a) return;
    var u;
    try{u=new URL(a.href)}catch(x){return}
    if(u.hostname!=='t.me'||!BOTS[u.pathname.toLowerCase()]||u.searchParams.has('start')) return;
    u.searchParams.set('start',tag());
    a.href=u.toString();
  }
  document.addEventListener('pointerdown',fix,true);
  document.addEventListener('click',fix,true);
})();`

export default function BotSource() {
  return <Script id="bot-source" strategy="afterInteractive">{CODE}</Script>
}
