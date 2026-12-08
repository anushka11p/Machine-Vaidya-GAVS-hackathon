import {t,setLanguage,localize,languages} from './i18n.js';
const content=document.querySelector('#guide-content'),source=content.innerHTML,select=document.querySelector('#guide-language');
let language='en';try{language=localStorage.getItem('mv-language')||'en';}catch{}
select.innerHTML=Object.entries(languages).map(([key,label])=>`<option value="${key}">${label}</option>`).join('');
function render(){setLanguage(language);select.value=language;content.innerHTML=source;localize(content);document.querySelector('label[for="guide-language"]').textContent=t('Language');document.title=t(document.body.dataset.title)+' · Machine Vaidya';}
select.addEventListener('change',()=>{language=select.value;try{localStorage.setItem('mv-language',language);}catch{}render();});render();
