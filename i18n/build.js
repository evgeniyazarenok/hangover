/* Собирает en.html из index.html и словаря en.json. Запуск: npm i acorn && node i18n/build.js
   Если в index.html появилась новая русская строка без перевода, сборка остановится и покажет её. */
const acorn=require('acorn'),fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..'), dict=require('./en.json');
const CYR=/[а-яё]/i;
let html=fs.readFileSync(path.join(root,'index.html'),'utf8');
function swap(from,to){
  if(!html.includes(from)) throw new Error('не найдено: '+from.slice(0,60));
  html=html.split(from).join(to);
}
function cut(re){ if(!re.test(html)) throw new Error('не найдено: '+re); html=html.replace(re,''); }

const found=html.match(/<script>\n([\s\S]*?)<\/script>/);
let js=found[1];
const REGEX={
  '([а-яё])-([а-яё])':'/([a-z])-([a-z])/gi',
  '(?:^|[\\u00a0«„("])([а-яё]+)$':'/(?:^|[\\u00a0“‘("])([a-z]+)$/i',
  '^(—|(же|бы|ли|б)([.,!?:;»)]|$))':'/^—/',
  '([.!?])\\s+(?=[А-ЯЁ])':'/([.!?])\\s+(?=[A-Z“])/g'
};
const edits=[], missing=[];
for(const t of acorn.tokenizer(js,{ecmaVersion:2020})){
  if(t.type.label==='string'&&CYR.test(t.value)){
    const en=dict[t.value];
    if(en===undefined) missing.push(t.value); else edits.push([t.start,t.end,JSON.stringify(en)]);
  }
  if(t.type.label==='regexp'&&CYR.test(t.value.pattern)){
    const en=REGEX[t.value.pattern];
    if(en===undefined) missing.push('/'+t.value.pattern+'/'); else edits.push([t.start,t.end,en]);
  }
}
if(missing.length){ console.error('Нет перевода ('+missing.length+'):\n'+missing.join('\n')); process.exit(1); }
for(const [a,b,v] of edits.reverse()) js=js.slice(0,a)+v+js.slice(b);
new Function(js); /* проверка синтаксиса */
html=html.replace(found[1],()=>js);

swap("var LANG='ru';","var LANG='en';");
swap('https://music.yandex.ru/search?text=','https://open.spotify.com/search/');
swap('https://www.kinopoisk.ru/index.php?kp_query=','https://www.justwatch.com/us/search?q=');
cut(/<script id="lang-start">[\s\S]*?<\/script>\n/);
cut(/<div id="langpick">[\s\S]*?<\/div>\n(?=<main)/);
swap('<html lang="ru">','<html lang="en">');
swap('<title>Огурчик: антипохмельный план на день</title>','<title>Cuke: a plan for the day after</title>');
const meta=(name,value)=>{
  const re=new RegExp('(<meta (?:name|property)="'+name+'" content=")[^"]*(">)');
  if(!re.test(html)) throw new Error('нет meta '+name);
  html=html.replace(re,(m,a,b)=>a+value+b);
};
meta('claude:search','A helper toy for the morning after a party. Three sliders, a short plan and small steps from pickled to fresh.');
meta('description','Three sliders, a short plan for the day and a path from pickled to fresh. 18+');
meta('og:title','Cuke: from pickled to fresh');
meta('og:description','How was last night? Let’s make a plan for today. 18+');
meta('apple-mobile-web-app-title','Cuke');
swap('href="manifest.webmanifest"','href="manifest-en.webmanifest"');
swap('Чтобы собрать план, нужен включённый JavaScript.','Please turn on JavaScript to build your plan.');
fs.writeFileSync(path.join(root,'en.html'),html);
console.log('en.html: строк переведено '+edits.length);
