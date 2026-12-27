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
  function clean(v){return String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,16)}
  try{
    var q=new URLSearchParams(location.search), c=q.get('utm_campaign'), s=q.get('utm_source');
    if(c||s){
      var tag=(c==='ny2026'?'ny':clean(c)||'x')+'_'+(clean(s)||'x');
      localStorage.setItem(K, JSON.stringify({t:tag, at:Date.now()}));
    }
  }catch(e){}
  function tag(){
    try{
      var v=JSON.parse(localStorage.getItem(K)||'null');
      if(v&&v.t&&Date.now()-v.at<14*DAY) return v.t;
    }catch(e){}
    return 'web';
  }
  function fix(e){
    var a=e.target&&e.target.closest&&e.target.closest('a[href]');
    if(!a) return;
    var h=a.getAttribute('href')||'';
    if(!/^https:\\/\\/t\\.me\\/(imperialzajavka_bot|topzajavka_bot)\\/?(\\?|$)/i.test(h)) return;
    if(/[?&]start=/.test(h)) return;
    a.setAttribute('href', h.replace(/\\/?$/,'').replace(/\\?$/,'')+(h.indexOf('?')>-1?'&':'?')+'start='+tag());
  }
  document.addEventListener('pointerdown',fix,true);
  document.addEventListener('click',fix,true);
})();`

export default function BotSource() {
  return <Script id="bot-source" strategy="afterInteractive">{CODE}</Script>
}
